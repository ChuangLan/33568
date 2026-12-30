import { NegotiateStance, RoomConfig, RoomSnapshot } from './types';

export type ClientMessage =
  | { type: 'PING' }
  | { type: 'SYNC' }
  | { type: 'CREATE_ROOM'; playerName: string; config?: Partial<RoomConfig> }
  | { type: 'JOIN_ROOM'; roomId: string; playerName: string }
  | { type: 'RECONNECT'; roomId: string; playerToken: string }
  | { type: 'LEAVE_ROOM' }
  | { type: 'UPDATE_CONFIG'; config: Partial<RoomConfig> }
  | { type: 'TOGGLE_READY' }
  | { type: 'ADD_BOT' }
  | { type: 'REMOVE_BOT'; botId: string }
  | { type: 'KICK_PLAYER'; targetPlayerId: string }
  | { type: 'START_GAME' }
  | { type: 'END_GAME' }
  | { type: 'NEXT_ROUND' }
  | { type: 'PLAY_CARDS'; cardIds: string[] }
  | { type: 'PASS' }
  | { type: 'INTERCEPT'; playSeq: number; cardIds: string[] }
  | { type: 'SKIP_INTERCEPT'; playSeq: number }
  | { type: 'EXTEND_INTERCEPT'; playSeq: number }
  | { type: 'TOGGLE_AUTOPLAY' }
  | { type: 'TRIBUTE_GIVE'; cardId: string }
  | { type: 'TRIBUTE_PICK'; cardId: string }
  | { type: 'TRIBUTE_RETURN'; cardId: string }
  | { type: 'TRIBUTE_RETURN_PICK'; cardId: string }
  | { type: 'NEGOTIATE_STANCE'; stance: NegotiateStance }
  | { type: 'NEGOTIATE_RECOMMEND'; targetPlayerId: string }
  | { type: 'NEGOTIATE_CHAT'; text: string };

export type ServerMessage =
  | { type: 'PONG' }
  | { type: 'WELCOME'; roomId: string; playerId: string; playerToken: string }
  | { type: 'LEFT_ROOM' }
  | { type: 'SERVER_UPDATING' }
  | { type: 'SNAPSHOT'; snapshot: RoomSnapshot }
  | { type: 'ERROR'; code: string; message: string };
