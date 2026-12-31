export type Suit = 'H' | 'S' | 'D' | 'C' | 'J';

/**
 * Natural card ranks:
 * 3..10 = 3..10
 * 11 = J, 12 = Q, 13 = K, 14 = A, 15 = 2
 * 16 = Small Joker, 17 = Big Joker
 */
export type Rank = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17;

/** Playable team level ranks ("会儿"): 4 and Q are never played */
export type LevelRank = 3 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 13 | 14;

export interface Card {
  id: string;
  deck: 0 | 1;
  suit: Suit;
  rank: Rank;
}

export type ComboType =
  | 'SINGLE'
  | 'PAIR'
  | 'TRIPLE'
  | 'STRAIGHT'
  | 'DOUBLE_STRAIGHT'
  | 'BOMB'
  | 'JOKER_BOMB'
  | 'FOUR_ONE_FOUR'
  | 'THREE_THREE_FIVE_SIX_EIGHT';

export interface Combo {
  type: ComboType;
  /** 1 = 33568, 2 = 414, 3 = Bomb/JokerBomb, 4 = Normal */
  tier: 1 | 2 | 3 | 4;
  cards: Card[];
  /** Effective rank power (or natural start rank for straights; 0 for joker bombs) */
  primaryRank: number;
  /** Card count for straight, pair count for double straight, effective weight for bombs */
  length: number;
  /** For 414 & 33568: 7=H flush, 6=S flush, 5=D flush, 4=C flush, 3=pure red, 2=pure black, 1=mixed */
  colorGrade?: number;
}

export type InterceptKind = 'CHA' | 'DIAN';

export type GameMode = 'SOLO' | 'TEAM';
export type DeckMode = 'SINGLE' | 'DOUBLE';
export type TeamId = 0 | 1; // 0 = odd seats (1,3,5 -> idx 0,2,4), 1 = even seats (2,4,6 -> idx 1,3,5)

export interface RoomConfig {
  mode: GameMode;
  deckMode: DeckMode;
  enable33568: boolean;
  enableTribute: boolean;
  turnTimeoutSec: number; // 0 = unlimited
  negotiateTimeoutSec: number; // default 15
  interceptWindowSec: number; // default 3
  enableExtend: boolean;
  extendLimitPerRound: number; // default 2
  extendSec: number; // default 10
  soloTargetScore?: number;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  mode: 'TEAM',
  deckMode: 'SINGLE',
  enable33568: true,
  enableTribute: true,
  turnTimeoutSec: 30,
  negotiateTimeoutSec: 15,
  interceptWindowSec: 3,
  enableExtend: false,
  extendLimitPerRound: 0,
  extendSec: 0,
};

/**
 * After each 岔/点 the 岔/点 button stays locked this long, so a late tap cannot hit the next action.
 * The server adds it to the follow-up window and to the AI delay.
 */
export const INTERCEPT_COOLDOWN_MS = 1000;

export type GamePhase =
  | 'LOBBY'
  | 'TRIBUTE_GIVE'
  | 'TRIBUTE_PICK'
  | 'TRIBUTE_RETURN'
  | 'TRIBUTE_RETURN_PICK'
  | 'NEGOTIATE_LEAD'
  | 'PLAYING'
  | 'ROUND_END'
  | 'MATCH_END';

export type PlaySubPhase = 'TURN_NORMAL' | 'INTERCEPT_WINDOW' | 'INTERCEPT_CHAIN';

export interface PublicPlayer {
  id: string;
  name: string;
  seat: number; // 0-indexed (displayed as seat + 1)
  team: TeamId; // seat % 2 (0 = odd team, 1 = even team)
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  autoPlay: boolean;
  handCount: number;
  finishedOrder: number | null; // 1-indexed finish order in current round
  extendRemaining: number;
  soloScore: number;
  lastAction?: string;
  /** Populated ONLY during ROUND_END / MATCH_END for players with remaining cards */
  remainingCards?: Card[];
}

export interface TablePlay {
  playSeq: number;
  playerId: string;
  combo: Combo;
  interceptKind?: InterceptKind;
}

export interface TributeCardEntry {
  card: Card;
  fromPlayerId: string;
  pickedByPlayerId?: string;
}

export interface TributePublicState {
  givers: string[]; // playerIds who must give tribute
  receivers: string[]; // playerIds who receive tribute (ordered by finish rank)
  returnPickOrder: string[]; // ordered givers for picking return cards
  tributePool: TributeCardEntry[];
  returnPool: TributeCardEntry[];
  currentActorId: string | null; // whose turn to pick (for PICK / RETURN_PICK)
  antiTributePlayerId?: string;
  antiTributeCards?: Card[];
  gouHuiLaiWaived?: boolean;
}

export type NegotiateStance = 'UNDECIDED' | 'WANT_LEAD' | 'YIELD';

export interface NegotiateMessage {
  playerId: string;
  text: string;
  timestamp: number;
}

export interface NegotiatePublicState {
  eligiblePlayerIds: string[];
  /** Only populated for eligible tribute-giving teammates */
  stances?: Record<string, NegotiateStance>;
  recommendations?: Record<string, string>; // voterId -> recommendedPlayerId
  messages?: NegotiateMessage[];
  deadlineAt: number;
}

export interface TeamProgressState {
  levels: [LevelRank, LevelRank]; // [team0, team1]
  currentHuiTeam: TeamId;
  currentHuiRank: LevelRank;
  /** If set, this team just fell from J to 3 and has a one-round "勾回来" chance */
  gouHuiLaiTeam: TeamId | null;
}

export interface RoundSummary {
  roundNumber: number;
  finishOrder: string[];
  caughtPlayerIds: string[];
  soloPointsAwarded?: Record<string, number>;
  winningTeam?: TeamId;
  levelDelta?: number;
  gouHuiLaiTriggered?: boolean; // fell from J to 3
  gouHuiLaiSucceeded?: boolean; // hooked back from 3 to J!
  matchWinnerPlayerId?: string;
  matchWinnerTeam?: TeamId;
  headline: string;
}

export type HistoryEventKind =
  | 'ROUND_START'
  | 'PLAY'
  | 'PASS'
  | 'INTERCEPT'
  | 'TRIBUTE'
  | 'NEGOTIATE'
  | 'ROUND_END';

export interface HistoryEvent {
  seq: number;
  timestamp: number;
  roundNumber: number;
  kind: HistoryEventKind;
  playerId?: string;
  playerName?: string;
  seat?: number;
  team?: TeamId;
  comboType?: ComboType;
  interceptKind?: InterceptKind;
  cards?: string[];
  detail: string;
}

export interface RoomHistoryRecord {
  recordId: string;
  roomId: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  closeReason?: 'ADMIN' | 'IDLE_TIMEOUT' | 'HOST_END' | 'SERVER_UPDATE' | 'ACTIVE';
  config: RoomConfig;
  players: { id: string; name: string; seat: number; team: TeamId; isBot: boolean }[];
  events: HistoryEvent[];
}

export interface RoomSnapshot {
  roomId: string;
  historyRecordId: string;
  config: RoomConfig;
  phase: GamePhase;
  playSubPhase: PlaySubPhase;
  roundNumber: number;
  players: PublicPlayer[];
  myPlayerId: string;
  myHand: Card[];
  teamProgress: TeamProgressState | null;
  currentTurnPlayerId: string | null;
  lastPlay: TablePlay | null;
  passedPlayerIds: string[];
  skippedInterceptPlayerIds: string[];
  interceptClosed: boolean;
  extendNotice: boolean; // true when someone used thinking extension
  autoPassActive?: boolean; // true ONLY for the active turn player when unable to beat lastPlay
  deadlineAt: number | null;
  tribute: TributePublicState | null;
  negotiate: NegotiatePublicState | null;
  lastRoundSummary: RoundSummary | null;
  announcements: string[];
  recentHistory: HistoryEvent[];
}
