import {
  canBeat,
  Card,
  Combo,
  createDeck,
  evaluateCombo,
  HistoryEvent,
  INTERCEPT_COOLDOWN_MS,
  Rank,
} from '@poker33568/shared';
import { GameRoom } from '../src/gameRoom';

/** Every rule the simulator checks. The key is what a failure report shows. */
export const RULES = {
  'cards-conserved': 'No card is lost, copied or invented',
  'hidden-cards': "A player never receives another player's hidden cards",
  'turn-valid': 'The player whose turn it is exists and still has cards',
  'turn-order': 'Only the player whose turn it is plays or passes',
  'play-beats': 'A play beats the cards on the table',
  'trick-leader': 'The winner of a trick leads the next one (or the 接风 player)',
  'trick-ends': 'A trick ends only after every other player with cards passed',
  'round-ends': 'A round ends as soon as it is decided',
  'one-host': 'A room with people in it has exactly one host, who is a person',
  'seats-valid': 'Seats are numbered 0..n-1 and teams alternate',
  'skip-is-final': 'A player who chose 不出 cannot 点/岔 the same card afterwards',
  'offline-autoplay': 'A player who is offline during a game is played by the AI',
  'auto-pass-fair': 'The 4 s automatic pass happens only when no card in the hand can win',
  'ai-timing': 'The AI moves within 5 s, but waits out the 岔/点 lock like everybody else',
  'legal-move-accepted': 'The server accepts a move that the player screen offers',
  'no-internal-error': 'The server never hits an unexpected error',
  'no-stuck-game': 'With people online, a game always moves forward',
} as const;

export type RuleId = keyof typeof RULES;
export type Report = (rule: RuleId, detail: string) => void;

const inGame = (room: GameRoom) => room.phase !== 'LOBBY';
const showsHands = (phase: string) => phase === 'ROUND_END' || phase === 'MATCH_END';

interface Previous {
  round: number;
  phase: string;
  turn: string | null;
  sub: string;
  lastPlayer: string | null;
  lastCombo: Combo | null;
  inHand: Set<string>;
  events: number;
  online: Set<string>;
}

const AI_LIMIT_MS = 5000;

/** Searches the whole hand for a normal play that beats `target`, splitting bombs if needed. */
export function findAnyBeat(hand: Card[], target: Combo, hui: Rank | null, enable33568: boolean): Card[] | null {
  const perRank = target.type === 'PAIR' || target.type === 'DOUBLE_STRAIGHT' ? 2 : 1;
  const isRun = target.type === 'STRAIGHT' || target.type === 'DOUBLE_STRAIGHT';
  if (!isRun && target.type !== 'SINGLE' && target.type !== 'PAIR') return null;
  const ranks = isRun ? target.length : 1;
  for (let start = 3; start + ranks - 1 <= 17; start++) {
    const cards: Card[] = [];
    for (let r = start; r < start + ranks; r++) {
      cards.push(...hand.filter((c) => c.rank === r).slice(0, perRank));
    }
    if (cards.length !== ranks * perRank) continue;
    const combo = evaluateCombo(cards, hui, enable33568);
    if (combo && canBeat(combo, target)) return cards;
  }
  return null;
}

/** Watches one room from the outside and compares it with the written rules of the game. */
export class RuleChecker {
  private prev: Previous | null = null;
  private passed = new Set<string>();
  private stateSince = 0;

  constructor(private readonly report: Report) {}

  check(room: GameRoom): void {
    this.checkSeats(room);
    if (!inGame(room)) {
      this.prev = null;
      return;
    }
    const inHand = this.checkCards(room);
    this.checkTurn(room);
    this.checkMoves(room);

    for (const p of room.players) {
      if (!p.isBot && !p.connected && !p.autoPlay) {
        const dropped = this.prev?.online.has(p.id);
        this.report(
          'offline-autoplay',
          `${p.name} ${dropped ? 'went offline during the game' : 'was offline before the game'}, but autoplay is off`
        );
      }
    }
    const turnChanged =
      this.prev?.turn !== room.currentTurnPlayerId ||
      this.prev?.sub !== room.playSubPhase ||
      this.prev?.events !== room.historyEvents.length;
    if (turnChanged) this.stateSince = Date.now();
    this.prev = {
      round: room.roundNumber,
      phase: room.phase,
      turn: room.currentTurnPlayerId,
      sub: room.playSubPhase,
      lastPlayer: room.lastPlay?.playerId ?? null,
      lastCombo: room.lastPlay?.combo ?? null,
      inHand,
      events: room.historyEvents.length,
      online: new Set(room.players.filter((p) => p.connected).map((p) => p.id)),
    };
  }

  private checkSeats(room: GameRoom): void {
    room.players.forEach((p, i) => {
      if (p.seat !== i || p.team !== i % 2) {
        this.report('seats-valid', `${p.name} is at index ${i} with seat ${p.seat} and team ${p.team}`);
      }
    });
    const people = room.players.filter((p) => !p.isBot);
    const hosts = room.players.filter((p) => p.isHost);
    if (people.length > 0 && (hosts.length !== 1 || hosts[0].isBot)) {
      this.report('one-host', `${hosts.length} hosts among ${people.length} people`);
    }
  }

  private checkCards(room: GameRoom): Set<string> {
    const total = createDeck(room.config.deckMode).length;
    const inHand = new Set<string>();
    let count = 0;
    const add = (c: Card) => {
      count += 1;
      inHand.add(c.id);
    };
    for (const p of room.players) p.hand.forEach(add);
    if (room.phase.startsWith('TRIBUTE') && room.tribute) {
      for (const e of [...room.tribute.tributePool, ...room.tribute.returnPool]) {
        if (!e.pickedByPlayerId) add(e.card);
      }
    }
    if (inHand.size !== count) this.report('cards-conserved', `${count - inHand.size} copied card(s)`);

    const prev = this.prev?.round === room.roundNumber ? this.prev : null;
    if (!prev || prev.phase.startsWith('TRIBUTE') || prev.phase === 'NEGOTIATE_LEAD') {
      const played = room.lastPlay ? room.lastPlay.combo.cards.length : 0;
      if (count + played !== total) {
        this.report('cards-conserved', `${count + played} cards at the start of play, expected ${total}`);
      }
      return inHand;
    }
    const played = new Set(room.lastPlay?.combo.cards.map((c) => c.id));
    if (room.lastPlay && played.size !== room.lastPlay.combo.cards.length) {
      this.report('cards-conserved', 'the same card was played twice in one move');
    }
    for (const id of inHand) {
      if (!prev.inHand.has(id)) this.report('cards-conserved', `card ${id} came back into play`);
    }
    for (const id of prev.inHand) {
      if (!inHand.has(id) && !played.has(id)) {
        this.report('cards-conserved', `card ${id} disappeared without being played`);
      }
    }
    return inHand;
  }

  private checkTurn(room: GameRoom): void {
    if (room.phase !== 'PLAYING') return;
    const holding = room.players.filter((p) => p.hand.length > 0);
    const decided =
      room.config.mode === 'SOLO' ? holding.length <= 1 : new Set(holding.map((p) => p.team)).size < 2;
    if (decided) this.report('round-ends', `play continues with ${holding.length} player(s) holding cards`);

    if (room.playSubPhase !== 'TURN_NORMAL') return;
    const turn = holding.find((p) => p.id === room.currentTurnPlayerId);
    if (!turn) {
      this.report('turn-valid', `turn belongs to ${room.currentTurnPlayerId}, who cannot play`);
    } else if (room.lastPlay && room.projectForPlayer(turn.id).autoPassActive) {
      const { mode, enable33568 } = room.config;
      const beat = findAnyBeat(turn.hand, room.lastPlay.combo, mode === 'TEAM' ? room.currentHuiRank : null, enable33568);
      if (beat) {
        this.report(
          'auto-pass-fair',
          `${turn.name} is passed automatically but can beat ${room.lastPlay.combo.cards.map((c) => c.id).join(' ')} with ${beat.map((c) => c.id).join(' ')}`
        );
      }
    }
  }

  private checkAiTiming(room: GameRoom, prev: Previous, fresh: HistoryEvent[]): void {
    const waited = Date.now() - this.stateSince;
    const move = fresh[0];
    if (!move || !room.players.find((p) => p.id === move.playerId)?.isBot) return;
    if (move.kind === 'INTERCEPT' && prev.sub === 'INTERCEPT_CHAIN' && waited < INTERCEPT_COOLDOWN_MS + 500) {
      this.report('ai-timing', `${move.playerName} used 点/岔 after only ${waited} ms`);
    }
    if ((move.kind === 'PLAY' || move.kind === 'PASS') && waited > AI_LIMIT_MS) {
      this.report('ai-timing', `${move.playerName} needed ${waited} ms to move`);
    }
  }

  private checkMoves(room: GameRoom): void {
    const prev = this.prev;
    if (!prev || prev.round !== room.roundNumber || prev.phase !== 'PLAYING') return;
    const fresh: HistoryEvent[] = room.historyEvents.slice(prev.events);
    const move = fresh.find((e) => e.kind === 'PLAY' || e.kind === 'PASS');
    if (move && (move.playerId !== prev.turn || prev.sub !== 'TURN_NORMAL')) {
      this.report('turn-order', `${move.playerName} made a ${move.kind} out of turn`);
    }
    this.checkAiTiming(room, prev, fresh);
    for (const e of fresh) {
      if (e.kind === 'PASS') this.passed.add(e.playerId!);
      else if (e.kind === 'PLAY' || e.kind === 'INTERCEPT') this.passed.clear();
    }
    const now = room.lastPlay;
    if (move?.kind === 'PLAY' && now && prev.lastCombo && prev.lastPlayer !== now.playerId) {
      if (!canBeat(now.combo, prev.lastCombo)) {
        this.report('play-beats', `${move.playerName} played ${now.combo.cards.map((c) => c.id).join(' ')} on stronger cards`);
      }
    }
    if (room.phase === 'PLAYING' && prev.lastPlayer && !now) {
      const waiting = room.players.filter(
        (p) => p.hand.length > 0 && p.id !== prev.lastPlayer && !this.passed.has(p.id)
      );
      if (prev.sub === 'TURN_NORMAL' && waiting.length > 0) {
        this.report('trick-ends', `the trick ended before ${waiting[0].name} could answer`);
      }
      const n = room.players.length;
      const winner = room.players.find((p) => p.id === prev.lastPlayer)!;
      let leader = winner;
      for (let step = 1; step <= n && leader.hand.length === 0; step++) {
        const next = room.players[(winner.seat + step) % n];
        if (next.hand.length > 0 && (room.config.mode === 'SOLO' || next.team === winner.team)) leader = next;
      }
      if (leader.id !== room.currentTurnPlayerId) {
        this.report('trick-leader', `${winner.name} won the trick, but the wrong player leads`);
      }
    }
  }
}

/** Looks through everything sent to one player for cards that player must not see. */
export function findHiddenCards(room: GameRoom, viewerId: string, text: string): string | null {
  if (showsHands(room.phase)) return null;
  const hidden = new Map<string, string>();
  for (const p of room.players) {
    if (p.id !== viewerId) for (const c of p.hand) hidden.set(c.id, p.name);
  }
  // Tribute cards and jokers shown for 抗贡 are public, even after they reach a hand
  for (const e of [...(room.tribute?.tributePool ?? []), ...(room.tribute?.returnPool ?? [])]) {
    hidden.delete(e.card.id);
  }
  for (const c of room.tribute?.antiTributeCards ?? []) hidden.delete(c.id);

  for (const [id] of text.matchAll(/\d-[HSDCJ]-\d+/g)) {
    if (hidden.has(id)) return `card ${id} of ${hidden.get(id)}`;
  }
  return null;
}
