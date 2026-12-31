import { ClientMessage, RoomConfig, ServerMessage } from '@poker33568/shared';
import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';
import { GameRoom } from '../src/gameRoom';
import { HistoryStore } from '../src/historyStore';
import { RoomManager } from '../src/roomManager';
import { KnownIssue } from './knownIssues';
import { Action, decide, FakeSocket, Phone } from './phone';
import { findHiddenCards, Report, RuleChecker, RuleId } from './rules';
import { brokenMessage, Trouble, TROUBLES, wrongMove } from './trouble';
import { between, chance, createRng, inWorld, pick, Rng, VirtualClock } from './world';

const SECOND = 1000;
/** Longest normal wait is 30 s, so 2 minutes without any change means that the game is stuck. */
const STUCK_MS = 120 * SECOND;
const CALM_ROUNDS = 2;
const MAX_STEPS = 60_000;

export interface Plan {
  seed: number;
  people: number;
  bots: number;
  mode: RoomConfig['mode'];
  deckMode: RoomConfig['deckMode'];
  enable33568: boolean;
  enableTribute: boolean;
  troubles: Trouble[];
  /** Trouble stops after this time. From then on everybody who is online plays normally. */
  troubleMs: number;
}

/** One recorded action: milliseconds since the start, phone number, action. */
export interface Input {
  at: number;
  phone: number;
  action: Action;
}

export interface Failure {
  rule: RuleId;
  detail: string;
  atMs: number;
}

export interface SimResult {
  plan: Plan;
  failure: Failure | null;
  /** Known issues that were seen but did not stop the game. */
  known: RuleId[];
  /** Everything the phones did in the troubled part; the calm part follows from it. */
  inputs: Input[];
  /** Hash of every message the server sent. Equal hashes mean equal games. */
  fingerprint: string;
  stats: { virtualMs: number; steps: number; rounds: number; intercepts: number; tributes: number; kinds: string[] };
}

export interface SimOptions {
  /** Failures of these rules are noted, and the game goes on. */
  known?: readonly KnownIssue[];
  /** Repeat these recorded actions in place of the troubled part of the game. */
  replay?: readonly Input[];
}

export function makePlan(seed: number, profile: 'mixed' | 'all' | 'none' = 'mixed'): Plan {
  const rng = createRng(seed);
  const team = chance(rng, 0.6);
  const total = team ? pick(rng, [4, 4, 6]) : between(rng, 2, 8);
  const people = between(rng, 1, Math.min(total, 6));
  const mixed = TROUBLES.filter(() => chance(rng, 0.5));
  return {
    seed,
    people,
    bots: total - people,
    mode: team ? 'TEAM' : 'SOLO',
    deckMode: total > 4 || chance(rng, 0.3) ? 'DOUBLE' : 'SINGLE',
    enable33568: chance(rng, 0.8),
    enableTribute: chance(rng, 0.85),
    troubles: profile === 'mixed' ? mixed : profile === 'all' ? [...TROUBLES] : [],
    troubleMs: between(rng, 1, 12) * 60 * SECOND,
  };
}

class Stop extends Error {}

export function simulate(plan: Plan, options: SimOptions = {}): SimResult {
  const errors: unknown[][] = [];
  return inWorld(plan.seed, (args) => errors.push(args), (clock) => new Simulation(plan, options, clock, errors).run());
}

class Simulation {
  private readonly start: number;
  private readonly phones: Phone[] = [];
  private readonly inputs: Input[] = [];
  private readonly known = new Set<RuleId>();
  private readonly kinds = new Set<string>();
  private readonly thinking = new Set<number>();
  private readonly sent = new Map<number, ClientMessage[]>();
  private readonly checker: RuleChecker;
  private readonly manager: RoomManager;
  private readonly later: [RuleId, string][] = [];
  private rng: Rng;
  private room: GameRoom | null = null;
  private failure: Failure | null = null;
  private calm = false;
  private readonly hash = createHash('md5');
  private steps = 0;
  private rounds = 0;
  private intercepts = 0;
  private tributes = 0;

  constructor(
    private readonly plan: Plan,
    private readonly options: SimOptions,
    private readonly clock: VirtualClock,
    private readonly errors: unknown[][]
  ) {
    this.start = clock.now;
    this.rng = createRng(plan.seed ^ 0xacce55);
    this.checker = new RuleChecker(this.report);
    const store = { save() {}, get: () => null, list: () => [] } as unknown as HistoryStore;
    this.manager = new RoomManager({ historyStore: store, maxRooms: 5 });
    for (let i = 0; i < plan.people; i++) this.phones.push(new Phone(i));
  }

  private report: Report = (rule, detail) => {
    if (this.options.known?.some((k) => k.rule === rule && k.match.test(detail))) {
      this.known.add(rule);
      return;
    }
    this.failure = { rule, detail, atMs: this.clock.now - this.start };
    throw new Stop();
  };

  private has = (t: Trouble) => !this.calm && this.plan.troubles.includes(t);

  run(): SimResult {
    try {
      if (this.options.replay) {
        for (const i of this.options.replay) this.clock.add(i.at, () => this.act(i.phone, i.action));
      } else {
        this.openRoom();
        this.scheduleTrouble();
      }
      this.runUntil(this.start + this.plan.troubleMs, () => false);
      this.beCalm();
    } catch (err) {
      if (!(err instanceof Stop)) throw err;
    } finally {
      this.manager.destroy();
    }
    return {
      plan: this.plan,
      failure: this.failure,
      known: [...this.known],
      inputs: this.inputs,
      fingerprint: this.hash.digest('hex').slice(0, 12),
      stats: {
        virtualMs: this.clock.now - this.start,
        steps: this.steps,
        rounds: this.rounds,
        intercepts: this.intercepts,
        tributes: this.tributes,
        kinds: [...this.kinds],
      },
    };
  }

  private runUntil(end: number, done: () => boolean): void {
    while (!done() && this.steps < MAX_STEPS && this.clock.step(end)) {
      this.steps += 1;
      this.afterStep();
    }
    if (this.steps < MAX_STEPS && !done()) this.clock.now = end;
  }

  /** Part 2: trouble is over. The game must now move forward by itself. */
  private beCalm(): void {
    this.calm = true;
    this.thinking.clear();
    this.rng = createRng(this.plan.seed ^ 0xca1a);
    for (const p of this.phones) if (p.online) this.think(p);

    let seen = this.progress();
    let since = this.clock.now;
    const lastRound = (this.room?.roundNumber ?? 0) + CALM_ROUNDS;
    const finished = () => {
      const now = this.progress();
      if (now !== seen) {
        seen = now;
        since = this.clock.now;
      }
      const room = this.room;
      return !room || room.phase === 'LOBBY' || room.phase === 'MATCH_END' || room.roundNumber > lastRound;
    };
    while (!finished() && this.steps < MAX_STEPS) {
      const quiet = !this.clock.step(since + STUCK_MS);
      if (quiet) {
        const room = this.room!;
        if (room.players.some((p) => !p.isBot && p.connected)) {
          const host = room.players.find((p) => p.isHost);
          this.clock.now = since + STUCK_MS;
          this.report(
            'no-stuck-game',
            `${room.phase} did not change for ${STUCK_MS / SECOND} s (host ${host?.connected ? 'online' : 'offline'})`
          );
        }
        return;
      }
      this.steps += 1;
      this.afterStep();
    }
  }

  private progress(): string {
    const r = this.room;
    if (!r) return '';
    const t = r.tribute;
    return [
      r.phase, r.playSubPhase, r.roundNumber, r.currentTurnPlayerId, r.lastPlay?.playSeq, r.passedPlayerIds.size,
      t?.submittedGivers.size, t?.submittedReturners.size, t?.pickIndex, t?.returnPickIndex,
    ].join('|');
  }

  private afterStep(): void {
    if (this.errors.length > 0) {
      this.report('no-internal-error', this.errors.splice(0).flat().map(String).join(' ').slice(0, 300));
    }
    const rooms = (this.manager as unknown as { rooms: Map<string, GameRoom> }).rooms;
    if (this.room && !rooms.has(this.room.roomId)) this.room = null;
    this.room ??= rooms.values().next().value ?? null;
    if (!this.room) return;
    this.kinds.add(this.room.phase === 'PLAYING' ? this.room.playSubPhase : this.room.phase);
    this.checker.check(this.room);
  }

  // --- Actions -------------------------------------------------------------------------------

  private act(index: number, action: Action): void {
    if (!this.calm) this.inputs.push({ at: this.clock.now - this.start, phone: index, action });
    const phone = this.phones[index];
    if (action.do === 'connect') {
      this.connect(phone);
    } else if (action.do === 'close') {
      const socket = phone.socket;
      if (!socket) return;
      phone.socket = null;
      socket.readyState = 3;
      this.manager.handleDisconnect(socket as unknown as WebSocket);
    } else if (phone.socket) {
      this.send(phone, action.msg, action.bad ?? false);
    }
  }

  private connect(phone: Phone): void {
    const socket: FakeSocket = new FakeSocket((text) => {
      this.hash.update(text);
      if (text.startsWith('{"type":"SNAPSHOT"')) {
        this.checkSnapshot(text);
        if (phone.socket !== socket) return;
        phone.receiveSnapshot(text);
        this.think(phone);
      } else if (phone.socket === socket) {
        phone.receive(JSON.parse(text) as ServerMessage);
      }
    });
    phone.socket = socket;
    this.manager.registerSocket(socket as unknown as WebSocket);
  }

  private checkSnapshot(text: string): void {
    const rooms = (this.manager as unknown as { rooms: Map<string, GameRoom> }).rooms;
    const read = (key: string) => text.match(`"${key}":"([^"]+)"`)?.[1] ?? '';
    const room = rooms.get(read('roomId'));
    const found = room && findHiddenCards(room, read('myPlayerId'), text);
    // The server catches errors, so note the failure now and stop after this step
    if (found) this.later.push(['hidden-cards', `player received ${found} during ${room.phase}`]);
  }

  private send(phone: Phone, msg: ClientMessage, bad: boolean): void {
    const real = this.lookUp(msg, phone) as ClientMessage;
    const room = this.room;
    const pid = phone.playerId;
    const skipped = Boolean(pid && room?.skippedInterceptPlayerIds.has(pid));
    const before = room?.lastPlay?.playSeq;

    phone.lastError = null;
    // The page did not send a broken message, so it does not react to the refusal
    phone.deafToErrors = bad;
    this.manager.handleMessage(phone.socket as unknown as WebSocket, real);
    phone.deafToErrors = false;

    for (const [rule, detail] of this.later.splice(0)) this.report(rule, detail);
    if (real.type === 'INTERCEPT' && room?.lastPlay?.playSeq !== before && room?.lastPlay?.playerId === pid) {
      this.intercepts += 1;
      if (skipped) this.report('skip-is-final', `player ${pid} chose 不出 and then used 点/岔 on the same card`);
    }
    if (real.type === 'TRIBUTE_GIVE' && !phone.lastError) this.tributes += 1;
    if (real.type === 'NEXT_ROUND' && !phone.lastError) this.rounds += 1;
    // The game words its own refusals in Chinese; any other text is an unexpected JavaScript error
    if (phone.lastError && !bad && !/[\u4e00-\u9fff]/.test(phone.lastError)) {
      this.report('no-internal-error', `${real.type}: ${phone.lastError}`);
    }
  }

  private lookUp(value: unknown, phone: Phone): unknown {
    if (typeof value === 'string' && value.startsWith('@')) {
      if (value === '@room') return this.room?.roomId ?? 'NOROOM';
      if (value === '@token') return phone.token;
      const n = Number(value.slice(2));
      if (value.startsWith('@p')) return this.phones[n % this.phones.length].playerId;
      return this.room?.players.filter((p) => p.isBot)[n]?.id ?? 'no-bot';
    }
    if (Array.isArray(value)) return value.map((v) => this.lookUp(v, phone));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.lookUp(v, phone)]));
    }
    return value;
  }

  // --- Behaviour of the people ----------------------------------------------------------------

  /** Plans something in the current part. What is still open when the calm part starts is dropped. */
  private after(ms: number, run: () => void): void {
    const { calm } = this;
    this.clock.add(ms, () => {
      if (calm === this.calm) run();
    });
  }

  private openRoom(): void {
    const { plan } = this;
    const say = (at: number, phone: number, msg: ClientMessage) =>
      this.after(at, () => this.act(phone, { do: 'send', msg }));
    for (const p of this.phones) this.after(p.index * 10, () => this.act(p.index, { do: 'connect' }));
    say(100, 0, { type: 'CREATE_ROOM', playerName: 'P0' });
    for (let i = 1; i < plan.people; i++) say(200 + i * 50, i, { type: 'JOIN_ROOM', roomId: '@room', playerName: `P${i}` });
    for (let i = 0; i < plan.bots; i++) say(600 + i * 50, 0, { type: 'ADD_BOT' });
    const { mode, deckMode, enable33568, enableTribute } = plan;
    say(1100, 0, { type: 'UPDATE_CONFIG', config: { mode, deckMode, enable33568, enableTribute } });
  }

  /** After each new screen, a person reacts once, some time later, to what the screen shows then. */
  private think(phone: Phone): void {
    if ((this.options.replay && !this.calm) || this.thinking.has(phone.index)) return;
    if (this.isAway(phone)) return;
    if (this.clock.now - this.start < 1200) {
      this.thinking.add(phone.index);
      this.after(1200, () => {
        this.thinking.delete(phone.index);
        this.think(phone);
      });
      return;
    }
    const { rng } = this;
    const slow = this.has('slow-player') && chance(rng, 0.15);
    const wait = slow ? between(rng, 5, 45) * SECOND : between(rng, 300, 3500);
    this.thinking.add(phone.index);
    this.after(wait, () => {
      this.thinking.delete(phone.index);
      const msg = phone.online && phone.snapshot ? decide(phone.snapshot, rng) : null;
      if (msg) this.tap(phone, msg);
    });
  }

  /** An away player stays online but does nothing once the game runs, so the time limits must help. */
  private isAway(phone: Phone): boolean {
    const last = this.phones.length - 1;
    const host = this.room?.players.find((p) => p.isHost);
    return (
      this.plan.troubles.includes('away-player') &&
      phone.index === last &&
      phone.playerId !== host?.id &&
      this.room?.phase !== 'LOBBY'
    );
  }

  private tap(phone: Phone, msg: ClientMessage): void {
    const { rng } = this;
    const delay = this.has('slow-network') ? between(rng, 20, 900) : 0;
    const deliver = () => {
      const history = this.sent.get(phone.index) ?? [];
      this.sent.set(phone.index, [...history.slice(-9), msg]);
      this.act(phone.index, { do: 'send', msg });
      if (delay === 0 && phone.online && phone.lastError) {
        this.report('legal-move-accepted', `${JSON.stringify(msg)} was refused: ${phone.lastError}`);
      }
      if (phone.lastError) this.think(phone);
    };
    if (delay === 0) deliver();
    else this.after(delay, deliver);
    if (this.has('double-tap') && chance(rng, 0.2)) {
      this.after(delay + between(rng, 1, 250), () => this.act(phone.index, { do: 'send', msg }));
    }
  }

  private scheduleTrouble(): void {
    const { rng } = this;
    const every = (t: Trouble, min: number, max: number, run: (p: Phone) => void) => {
      if (!this.plan.troubles.includes(t)) return;
      const next = () =>
        this.after(between(rng, min, max) * SECOND, () => {
          run(pick(rng, this.phones));
          next();
        });
      next();
    };
    const say = (p: Phone, msg: ClientMessage, bad = false) => this.act(p.index, { do: 'send', msg, bad });
    const reconnect = (p: Phone) => {
      this.act(p.index, { do: 'connect' });
      say(p, { type: 'RECONNECT', roomId: '@room', playerToken: '@token' });
    };
    const drop = (p: Phone, backAfter: number | null) => {
      this.act(p.index, { do: 'close' });
      if (backAfter !== null) {
        this.after(backAfter * SECOND, () => {
          if (!p.online && p.token) reconnect(p);
        });
      }
    };

    every('old-message', 5, 40, (p) => {
      const old = this.sent.get(p.index);
      if (p.online && old?.length) say(p, pick(rng, old));
    });
    every('wrong-move', 3, 25, (p) => {
      if (p.online && p.snapshot && p.snapshot.phase !== 'LOBBY') say(p, wrongMove(p.snapshot, rng));
    });
    every('broken-message', 5, 40, (p) => {
      if (p.online) say(p, brokenMessage(rng), true);
    });
    every('connection-drop', 15, 120, (p) => {
      if (p.online) drop(p, chance(rng, 0.75) ? between(rng, 1, 90) : null);
    });
    every('autoplay-switch', 10, 90, (p) => {
      if (p.online && p.snapshot && p.snapshot.phase !== 'LOBBY') say(p, { type: 'TOGGLE_AUTOPLAY' });
    });
    every('second-screen', 20, 120, (p) => {
      // The old screen stays open, but this person now looks at the new one
      if (p.online && p.token) reconnect(p);
    });
    every('host-powers', 60, 400, () => {
      const host = this.phones.find((p) => p.snapshot?.players.find((x) => x.id === p.playerId)?.isHost);
      if (!host?.online) return;
      say(host, pick<ClientMessage>(rng, [
        { type: 'KICK_PLAYER', targetPlayerId: '@p1' },
        { type: 'REMOVE_BOT', botId: '@b0' },
        { type: 'END_GAME' },
      ]));
    });
    if (this.plan.troubles.includes('leave-in-lobby') && this.phones.length > 1) {
      this.after(1120, () => say(pick(rng, this.phones.slice(0, 2)), { type: 'LEAVE_ROOM' }));
      this.after(1130, () => {
        const host = this.room?.players.find((x) => x.isHost);
        const phone = this.phones.find((x) => x.playerId === host?.id);
        if (phone) say(phone, { type: 'ADD_BOT' });
        if (phone) say(phone, { type: 'UPDATE_CONFIG', config: { deckMode: this.plan.deckMode } });
      });
    }
    if (this.plan.troubles.includes('offline-in-lobby') && this.phones.length > 1) {
      const p = this.phones[between(rng, 1, this.phones.length - 1)];
      // Ready, then gone: the game starts without this person
      this.after(1150, () => {
        if (p.snapshot && !p.snapshot.players.find((x) => x.id === p.playerId)?.ready) say(p, { type: 'TOGGLE_READY' });
        drop(p, chance(rng, 0.5) ? between(rng, 30, 240) : null);
      });
    }
  }
}
