import {
  ClientMessage,
  findHints,
  findPlayableIntercepts,
  getMaxSingleCards,
  RoomSnapshot,
  ServerMessage,
} from '@poker33568/shared';
import { chance, pick, Rng } from './world';

export type Ref = string;
/** Something a phone does. Texts that start with "@" are looked up when the action runs. */
export type Action = { do: 'connect' } | { do: 'close' } | { do: 'send'; msg: ClientMessage; bad?: boolean };

/** The network side of one phone: an in-memory stand-in for a WebSocket. */
export class FakeSocket {
  readyState = 1;
  constructor(private readonly onText: (text: string) => void) {}
  send(text: string): void {
    if (this.readyState === 1) this.onText(text);
  }
}

/** One person with a phone. It knows only what the server sent to it, like the real web page. */
export class Phone {
  socket: FakeSocket | null = null;
  token: string | null = null;
  roomId: string | null = null;
  playerId: string | null = null;
  lastError: string | null = null;
  deafToErrors = false;

  private screen: RoomSnapshot | null = null;
  private unread: string | null = null;

  constructor(readonly index: number) {}

  get online(): boolean {
    return this.socket !== null;
  }

  /** What the screen shows now. The text is read only on demand, because most screens are replaced unseen. */
  get snapshot(): RoomSnapshot | null {
    if (this.unread) {
      this.screen = (JSON.parse(this.unread) as Extract<ServerMessage, { type: 'SNAPSHOT' }>).snapshot;
      this.unread = null;
    }
    return this.screen;
  }

  receiveSnapshot(text: string): void {
    this.unread = text;
    this.lastError = null;
  }

  private forgetRoom(): void {
    this.screen = null;
    this.unread = null;
    this.token = null;
  }

  receive(msg: ServerMessage): void {
    if (msg.type === 'WELCOME') {
      this.token = msg.playerToken;
      this.roomId = msg.roomId;
      this.playerId = msg.playerId;
      this.lastError = null;
    } else if (msg.type === 'LEFT_ROOM') {
      this.forgetRoom();
    } else if (msg.type === 'ERROR' && !this.deafToErrors) {
      this.lastError = msg.message;
      // Same cases as in packages/web/src/net/useGameClient.ts
      if (msg.code === 'KICKED' || msg.code === 'ROOM_CLOSED' || /已失效|无效的重连凭证|房间不存在/.test(msg.message)) {
        this.forgetRoom();
      }
    }
  }
}

/** Chooses the next sensible action from what the screen shows, or null when there is nothing to do. */
export function decide(s: RoomSnapshot, rng: Rng): ClientMessage | null {
  const me = s.players.find((p) => p.id === s.myPlayerId);
  if (!me) return null;
  const hui = s.config.mode === 'TEAM' ? (s.teamProgress?.currentHuiRank ?? null) : null;

  switch (s.phase) {
    case 'LOBBY': {
      if (!me.isHost) return me.ready ? null : { type: 'TOGGLE_READY' };
      const n = s.players.length;
      const enough = s.config.mode === 'TEAM' ? n === 4 || n === 6 : n >= 2;
      return enough && s.players.every((p) => p.ready || p.isHost) ? { type: 'START_GAME' } : null;
    }
    case 'ROUND_END':
      return me.isHost ? { type: 'NEXT_ROUND' } : null;
    case 'MATCH_END':
      return null;
  }
  if (me.autoPlay) return null;

  const { lastPlay, tribute, myHand } = s;
  const id = s.myPlayerId;
  switch (s.phase) {
    case 'PLAYING': {
      if (s.playSubPhase !== 'TURN_NORMAL') {
        if (!lastPlay || s.interceptClosed || lastPlay.playerId === id) return null;
        if (myHand.length === 0 || s.skippedInterceptPlayerIds.includes(id)) return null;
        const options = findPlayableIntercepts(myHand, lastPlay.combo, s.playSubPhase === 'INTERCEPT_CHAIN');
        if (options.length === 0) return null;
        return chance(rng, 0.6)
          ? { type: 'INTERCEPT', playSeq: lastPlay.playSeq, cardIds: options[0].map((c) => c.id) }
          : { type: 'SKIP_INTERCEPT', playSeq: lastPlay.playSeq };
      }
      if (s.currentTurnPlayerId !== id) return null;
      const target = lastPlay && lastPlay.playerId !== id ? lastPlay.combo : null;
      const hints = findHints(myHand, target, hui, s.config.enable33568);
      if (target && (hints.length === 0 || chance(rng, 0.25))) return { type: 'PASS' };
      if (hints.length === 0) return null;
      return { type: 'PLAY_CARDS', cardIds: pick(rng, hints).map((c) => c.id) };
    }
    case 'TRIBUTE_GIVE':
      if (!tribute?.givers.includes(id) || tribute.tributePool.some((e) => e.fromPlayerId === id)) return null;
      return { type: 'TRIBUTE_GIVE', cardId: pick(rng, getMaxSingleCards(myHand, hui)).id };
    case 'TRIBUTE_RETURN':
      if (!tribute?.receivers.includes(id) || tribute.returnPool.some((e) => e.fromPlayerId === id)) return null;
      return { type: 'TRIBUTE_RETURN', cardId: pick(rng, myHand).id };
    case 'TRIBUTE_PICK':
    case 'TRIBUTE_RETURN_PICK': {
      if (tribute?.currentActorId !== id) return null;
      const giving = s.phase === 'TRIBUTE_PICK';
      const free = (giving ? tribute.tributePool : tribute.returnPool).filter((e) => !e.pickedByPlayerId);
      if (free.length === 0) return null;
      return { type: giving ? 'TRIBUTE_PICK' : 'TRIBUTE_RETURN_PICK', cardId: pick(rng, free).card.id };
    }
    case 'NEGOTIATE_LEAD':
      if (s.negotiate?.stances?.[id] !== 'UNDECIDED') return null;
      return { type: 'NEGOTIATE_STANCE', stance: chance(rng, 0.4) ? 'WANT_LEAD' : 'YIELD' };
  }
  return null;
}
