import {
  Card,
  checkAntiTribute,
  checkIntercept,
  ComboType,
  createDeck,
  createInitialTeamProgress,
  DEFAULT_ROOM_CONFIG,
  evaluateCombo,
  findHints,
  findPlayableIntercepts,
  formatRank,
  GamePhase,
  getDefaultSoloTargetScore,
  getEffectiveRankPower,
  getMaxSingleCards,
  getMinSingleCard,
  getSoloPointsTable,
  HistoryEvent,
  HistoryEventKind,
  INTERCEPT_COOLDOWN_MS,
  InterceptKind,
  isInterceptableCombo,
  NegotiateMessage,
  NegotiatePublicState,
  NegotiateStance,
  PlaySubPhase,
  PublicPlayer,
  Rank,
  resolveTeamRoundProgression,
  RoomConfig,
  RoomHistoryRecord,
  RoomSnapshot,
  RoundSummary,
  sortHand,
  Suit,
  TablePlay,
  TeamId,
  TeamProgressState,
  TributeCardEntry,
  TributePublicState,
  canBeat,
} from '@poker33568/shared';
import crypto from 'node:crypto';
import {
  AiPlayerInfo,
  chooseSmartIntercept,
  chooseSmartPlay,
  chooseSmartReturnTribute,
  evaluateHandStructure,
} from './ai';

export interface InternalPlayer {
  id: string;
  token: string;
  name: string;
  seat: number;
  team: TeamId;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  autoPlay: boolean;
  hand: Card[];
  finishedOrder: number | null;
  extendRemaining: number;
  soloScore: number;
  lastAction?: string;
}

interface InternalTributeState {
  givers: string[];
  receivers: string[];
  returnPickOrder: string[];
  tributePool: TributeCardEntry[];
  returnPool: TributeCardEntry[];
  submittedGivers: Set<string>;
  submittedReturners: Set<string>;
  pickIndex: number;
  returnPickIndex: number;
  antiTributePlayerId?: string;
  antiTributeCards?: Card[];
  gouHuiLaiWaived?: boolean;
}

interface InternalNegotiateState {
  eligiblePlayerIds: string[];
  stances: Record<string, NegotiateStance>;
  recommendations: Record<string, string>;
  messages: NegotiateMessage[];
  deadlineAt: number;
}

export type BroadcastFn = (room: GameRoom) => void;

const SUIT_CHAR: Record<Suit, string> = { H: '♥', S: '♠', D: '♦', C: '♣', J: '' };
function formatCardLabel(card: Card): string {
  if (card.rank === 16) return '小王';
  if (card.rank === 17) return '大王';
  return `${SUIT_CHAR[card.suit]}${formatRank(card.rank)}`;
}

/** How long a finished match still counts as active before a server update may close the room. */
export const MATCH_RESULT_GRACE_MS = 60 * 1000;

export class GameRoom {
  readonly roomId: string;
  readonly historyRecordId: string;
  readonly createdAt: number;
  lastActivityAt: number;
  config: RoomConfig;
  phase: GamePhase = 'LOBBY';
  playSubPhase: PlaySubPhase = 'TURN_NORMAL';
  roundNumber = 0;
  players: InternalPlayer[] = [];
  teamProgress: TeamProgressState | null = null;
  currentTurnPlayerId: string | null = null;
  lastPlay: TablePlay | null = null;
  passedPlayerIds = new Set<string>();
  skippedInterceptPlayerIds = new Set<string>();
  interceptClosed = true;
  extendNotice = false;
  deadlineAt: number | null = null;
  tribute: InternalTributeState | null = null;
  negotiate: InternalNegotiateState | null = null;
  lastRoundSummary: RoundSummary | null = null;
  announcements: string[] = [];
  historyEvents: HistoryEvent[] = [];

  private historySeq = 0;
  private playSeq = 0;
  private autoPassActive = false;
  private finishOrder: string[] = [];
  private prevFirstFinisherId: string | null = null;
  private prevCaughtIds: string[] = [];
  private prevFinishOrder: string[] = [];
  private prevRemainingCounts: Record<string, number> = {};
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private onBroadcast: BroadcastFn;
  private onHistoryFlush?: (record: RoomHistoryRecord) => void;
  private botCounter = 0;
  private botDelayMs: number;
  private interceptCooldownMs: number;
  private dealAnimEndsAt = 0;

  constructor(
    roomId: string,
    onBroadcast: BroadcastFn,
    initialConfig?: Partial<RoomConfig>,
    options?: {
      botDelayMs?: number;
      interceptCooldownMs?: number;
      onHistoryFlush?: (record: RoomHistoryRecord) => void;
    }
  ) {
    this.roomId = roomId;
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
    this.historyRecordId = `${roomId}_${this.createdAt}`;
    this.config = { ...DEFAULT_ROOM_CONFIG, ...initialConfig };
    this.onBroadcast = onBroadcast;
    this.onHistoryFlush = options?.onHistoryFlush;
    this.botDelayMs = options?.botDelayMs ?? 1000;
    this.interceptCooldownMs = options?.interceptCooldownMs ?? INTERCEPT_COOLDOWN_MS;
  }

  touchActivity(): void {
    this.lastActivityAt = Date.now();
  }

  /**
   * Whether replacing the server now would interrupt this room's game. Breaks between rounds count
   * as part of the game; a finished match counts a little longer so players can read the result.
   */
  isGameActive(now = Date.now()): boolean {
    if (this.phase === 'LOBBY') return false;
    if (this.phase === 'MATCH_END') return now - this.lastActivityAt < MATCH_RESULT_GRACE_MS;
    return true;
  }

  private recordEvent(
    kind: HistoryEventKind,
    detail: string,
    extra?: {
      player?: InternalPlayer;
      comboType?: ComboType;
      interceptKind?: InterceptKind;
      cards?: Card[];
    }
  ): void {
    this.historySeq += 1;
    this.historyEvents.push({
      seq: this.historySeq,
      timestamp: Date.now(),
      roundNumber: this.roundNumber,
      kind,
      playerId: extra?.player?.id,
      playerName: extra?.player?.name,
      seat: extra?.player?.seat,
      team: extra?.player?.team,
      comboType: extra?.comboType,
      interceptKind: extra?.interceptKind,
      cards: extra?.cards?.map(formatCardLabel),
      detail,
    });
  }

  exportHistoryRecord(
    closeReason: RoomHistoryRecord['closeReason'] = 'ACTIVE',
    closedAt?: number
  ): RoomHistoryRecord {
    return {
      recordId: this.historyRecordId,
      roomId: this.roomId,
      createdAt: this.createdAt,
      updatedAt: Date.now(),
      closedAt,
      closeReason,
      config: { ...this.config },
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        team: p.team,
        isBot: p.isBot,
      })),
      events: [...this.historyEvents],
    };
  }

  private flushHistory(closeReason: RoomHistoryRecord['closeReason'] = 'ACTIVE', closedAt?: number): void {
    if (this.onHistoryFlush && this.historyEvents.length > 0) {
      this.onHistoryFlush(this.exportHistoryRecord(closeReason, closedAt));
    }
  }

  destroy(): void {
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    this.deadlineAt = null;
    this.autoPassActive = false;
  }

  private clearPhaseTimer(): void {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    this.deadlineAt = null;
    this.autoPassActive = false;
  }

  private pushAnnouncement(msg: string): void {
    this.announcements.push(msg);
    if (this.announcements.length > 20) {
      this.announcements.shift();
    }
  }

  get currentHuiRank(): Rank | null {
    if (this.config.mode !== 'TEAM' || !this.teamProgress) return null;
    return this.teamProgress.currentHuiRank;
  }

  private getPlayer(playerId: string): InternalPlayer | undefined {
    return this.players.find((p) => p.id === playerId);
  }

  private reassignSeats(): void {
    this.players.forEach((p, idx) => {
      p.seat = idx;
      p.team = (idx % 2) as TeamId;
    });
  }

  addPlayer(name: string, isBot = false): InternalPlayer {
    if (this.phase !== 'LOBBY') {
      throw new Error('游戏已开始，无法加入');
    }
    if (this.players.length >= 8) {
      throw new Error('房间人数已满');
    }
    const id = isBot ? `bot_${++this.botCounter}_${crypto.randomBytes(2).toString('hex')}` : crypto.randomUUID();
    const token = crypto.randomBytes(16).toString('hex');
    const isHost = this.players.filter((p) => !p.isBot).length === 0 && !isBot;
    const seat = this.players.length;
    const player: InternalPlayer = {
      id,
      token,
      name: name.trim() || `玩家${seat + 1}`,
      seat,
      team: (seat % 2) as TeamId,
      isHost,
      isBot,
      connected: true,
      ready: isBot || isHost,
      autoPlay: isBot,
      hand: [],
      finishedOrder: null,
      extendRemaining: this.config.extendLimitPerRound,
      soloScore: 0,
    };
    this.players.push(player);
    this.touchActivity();
    this.syncDefaultDeckAndMode();
    this.pushAnnouncement(`${player.name} 加入了房间`);
    this.broadcast();
    return player;
  }

  addBot(requesterId: string): InternalPlayer {
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以添加机器人');
    const botNames = ['阿强(AI)', '小红(AI)', '老王(AI)', '阿珍(AI)', '小李(AI)', '大明(AI)'];
    const name = botNames[this.botCounter % botNames.length];
    return this.addPlayer(name, true);
  }

  removeBot(requesterId: string, botId: string): void {
    this.kickPlayer(requesterId, botId);
  }

  kickPlayer(requesterId: string, targetPlayerId: string): InternalPlayer {
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以踢人');
    if (requesterId === targetPlayerId) throw new Error('房主不能踢出自己');
    const idx = this.players.findIndex((p) => p.id === targetPlayerId);
    if (idx === -1) throw new Error('未找到该玩家');

    const removed = this.players.splice(idx, 1)[0];
    const wasInGame = this.phase !== 'LOBBY';

    if (wasInGame) {
      this.clearTimers();
      this.dealAnimEndsAt = 0;
      this.flushHistory('HOST_END', Date.now());
      this.phase = 'LOBBY';
      this.playSubPhase = 'TURN_NORMAL';
      this.roundNumber = 0;
      this.currentTurnPlayerId = null;
      this.lastPlay = null;
      this.passedPlayerIds.clear();
      this.skippedInterceptPlayerIds.clear();
      this.interceptClosed = true;
      this.extendNotice = false;
      this.tribute = null;
      this.negotiate = null;
      this.teamProgress = null;
      this.lastRoundSummary = null;
      this.finishOrder = [];
      this.prevFirstFinisherId = null;
      this.prevCaughtIds = [];
      this.prevFinishOrder = [];
      this.prevRemainingCounts = {};
      for (const p of this.players) {
        p.hand = [];
        p.finishedOrder = null;
        p.lastAction = undefined;
        p.soloScore = 0;
        p.autoPlay = p.isBot;
        p.ready = p.isBot || p.isHost;
      }
    }

    this.reassignSeats();
    this.syncDefaultDeckAndMode();
    this.touchActivity();
    this.pushAnnouncement(
      wasInGame
        ? `房主将 ${removed.name} 移出房间，已返回房间准备页`
        : `房主将 ${removed.name} 移出了房间`
    );
    this.broadcast();
    return removed;
  }

  /**
   * Frees the seat of a player who leaves the lobby on purpose (a dropped connection keeps the seat).
   * If the host leaves, the next human in seat order takes over, preferring connected players.
   */
  leaveRoom(playerId: string): void {
    if (this.phase !== 'LOBBY') throw new Error('对局进行中，无法退出房间');
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) throw new Error('未找到该玩家');

    const left = this.players.splice(idx, 1)[0];
    this.pushAnnouncement(`${left.name} 退出了房间`);

    if (left.isHost) {
      const humans = this.players.filter((p) => !p.isBot);
      const newHost = humans.find((p) => p.connected) ?? humans[0];
      if (newHost) {
        newHost.isHost = true;
        newHost.ready = true;
        this.pushAnnouncement(`${newHost.name} 成为新房主`);
      }
    }

    this.reassignSeats();
    this.syncDefaultDeckAndMode();
    this.touchActivity();
    this.broadcast();
  }

  private syncDefaultDeckAndMode(): void {
    const n = this.players.length;
    if (n <= 4) {
      this.config.deckMode = 'SINGLE';
    } else {
      this.config.deckMode = 'DOUBLE';
    }
  }

  updateConfig(requesterId: string, patch: Partial<RoomConfig>): void {
    if (this.phase !== 'LOBBY') throw new Error('只能在准备阶段修改规则');
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以修改规则');
    this.config = { ...this.config, ...patch };
    this.touchActivity();
    this.broadcast();
  }

  toggleReady(playerId: string): void {
    if (this.phase !== 'LOBBY') return;
    const p = this.getPlayer(playerId);
    if (!p) return;
    p.ready = !p.ready;
    this.touchActivity();
    this.broadcast();
  }

  setConnection(playerId: string, connected: boolean): void {
    const p = this.getPlayer(playerId);
    if (!p || p.isBot) return;
    p.connected = connected;
    if (!connected && this.phase !== 'LOBBY') {
      p.autoPlay = true;
      this.pushAnnouncement(`${p.name} 暂时断线，已开启自动托管`);
      this.scheduleBotOrAutoAction();
    } else if (connected && p.autoPlay && this.phase !== 'LOBBY') {
      p.autoPlay = false;
      this.pushAnnouncement(`${p.name} 已重连回到牌桌`);
    }
    this.broadcast();
  }

  toggleAutoPlay(playerId: string): void {
    const p = this.getPlayer(playerId);
    if (!p || p.isBot) return;
    p.autoPlay = !p.autoPlay;
    this.broadcast();
    if (p.autoPlay) {
      this.scheduleBotOrAutoAction();
    }
  }

  findPlayerByToken(token: string): InternalPlayer | undefined {
    return this.players.find((p) => p.token === token);
  }

  startGame(requesterId: string): void {
    if (this.phase !== 'LOBBY' && this.phase !== 'MATCH_END') {
      throw new Error('当前状态无法开始游戏');
    }
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以开始游戏');
    const n = this.players.length;
    if (n < 2) throw new Error('至少需要 2 名玩家');
    if (this.config.mode === 'TEAM' && n !== 4 && n !== 6) {
      throw new Error('组队模式仅限 4 人或 6 人');
    }
    if (this.players.some((p) => !p.ready && !p.isHost && !p.isBot)) {
      throw new Error('还有玩家未准备');
    }

    // Reset full match state
    this.roundNumber = 0;
    this.prevFirstFinisherId = null;
    this.prevCaughtIds = [];
    this.prevFinishOrder = [];
    this.prevRemainingCounts = {};
    this.lastRoundSummary = null;
    for (const p of this.players) {
      p.soloScore = 0;
      p.autoPlay = p.isBot;
    }
    this.teamProgress = this.config.mode === 'TEAM' ? createInitialTeamProgress() : null;
    this.startRound();
  }

  nextRound(requesterId: string): void {
    if (this.phase !== 'ROUND_END') throw new Error('当前不在单场结算阶段');
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以开始下一场');
    this.startRound();
  }

  endGame(requesterId: string): void {
    if (this.phase === 'LOBBY') throw new Error('游戏尚未开始');
    const req = this.getPlayer(requesterId);
    if (!req?.isHost) throw new Error('只有房主可以结束游戏');
    this.clearTimers();
    this.dealAnimEndsAt = 0;
    this.touchActivity();
    this.flushHistory('HOST_END', Date.now());
    this.phase = 'LOBBY';
    this.playSubPhase = 'TURN_NORMAL';
    this.roundNumber = 0;
    this.currentTurnPlayerId = null;
    this.lastPlay = null;
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.interceptClosed = true;
    this.extendNotice = false;
    this.tribute = null;
    this.negotiate = null;
    this.teamProgress = null;
    this.lastRoundSummary = null;
    this.finishOrder = [];
    this.prevFirstFinisherId = null;
    this.prevCaughtIds = [];
    this.prevFinishOrder = [];
    this.prevRemainingCounts = {};
    for (const p of this.players) {
      p.hand = [];
      p.finishedOrder = null;
      p.lastAction = undefined;
      p.soloScore = 0;
      p.autoPlay = p.isBot;
      p.ready = p.isBot || p.isHost;
    }
    this.pushAnnouncement('房主结束了当前游戏，返回房间准备页');
    this.broadcast();
  }

  private startRound(): void {
    this.clearTimers();
    this.dealAnimEndsAt = this.botDelayMs > 0 ? Date.now() + 2300 : 0;
    this.roundNumber += 1;
    this.finishOrder = [];
    this.lastPlay = null;
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.interceptClosed = true;
    this.extendNotice = false;
    this.tribute = null;
    this.negotiate = null;

    const n = this.players.length;
    const starterIdx =
      this.roundNumber === 1 || !this.prevFirstFinisherId
        ? Math.floor(Math.random() * n)
        : Math.max(0, this.players.findIndex((p) => p.id === this.prevFirstFinisherId));

    const starterId = this.players[starterIdx].id;

    // Shuffle and deal clockwise starting from starterIdx
    const deck = createDeck(this.config.deckMode);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }

    for (const p of this.players) {
      p.hand = [];
      p.finishedOrder = null;
      p.extendRemaining = this.config.extendLimitPerRound;
      p.lastAction = undefined;
    }

    let firstHeart3PlayerId: string | null = null;
    for (let i = 0; i < deck.length; i++) {
      const targetIdx = (starterIdx + i) % n;
      const card = deck[i];
      this.players[targetIdx].hand.push(card);
      if (!firstHeart3PlayerId && card.suit === 'H' && card.rank === 3) {
        firstHeart3PlayerId = this.players[targetIdx].id;
      }
    }

    const roundLeaderId =
      this.roundNumber === 1 && firstHeart3PlayerId ? firstHeart3PlayerId : starterId;
    const roundLeader = this.getPlayer(roundLeaderId)!;

    const hui = this.currentHuiRank;
    for (const p of this.players) {
      p.hand = sortHand(p.hand, hui);
    }

    if (this.config.mode === 'TEAM' && this.teamProgress) {
      const huiName = formatRank(this.teamProgress.currentHuiRank);
      const teamLabel = this.teamProgress.currentHuiTeam === 0 ? '红队' : '蓝队';
      const leadNote = this.roundNumber === 1 ? `（${roundLeader.name} 首个抓到♥3 优先出牌）` : '';
      const msg =
        this.teamProgress.gouHuiLaiTeam !== null
          ? `第 ${this.roundNumber} 场开始！【勾回来场】打 ${teamLabel} 的 ${huiName}，本场免贡！`
          : `第 ${this.roundNumber} 场开始！本场打 ${teamLabel} 的会儿：${huiName}${leadNote}`;
      this.pushAnnouncement(msg);
      this.recordEvent('ROUND_START', msg);
    } else {
      const leadNote =
        this.roundNumber === 1
          ? `由首个抓到♥3 的 ${roundLeader.name} 优先出牌`
          : `由 ${this.players[starterIdx].name} 开始发牌`;
      const msg = `第 ${this.roundNumber} 场开始！${leadNote}`;
      this.pushAnnouncement(msg);
      this.recordEvent('ROUND_START', msg);
    }
    this.touchActivity();

    this.beginTributeOrPlay(roundLeaderId);
  }

  private beginTributeOrPlay(defaultLeaderId: string): void {
    // Check if tribute applies
    const isGouHuiLaiWaived = this.config.mode === 'TEAM' && this.teamProgress?.gouHuiLaiTeam !== null;
    if (!this.config.enableTribute || this.roundNumber === 1 || this.prevCaughtIds.length === 0 || isGouHuiLaiWaived) {
      if (isGouHuiLaiWaived && this.prevCaughtIds.length > 0) {
        this.tribute = {
          givers: [],
          receivers: [],
          returnPickOrder: [],
          tributePool: [],
          returnPool: [],
          submittedGivers: new Set(),
          submittedReturners: new Set(),
          pickIndex: 0,
          returnPickIndex: 0,
          gouHuiLaiWaived: true,
        };
      }
      this.enterPlaying(defaultLeaderId);
      return;
    }

    const givers = [...this.prevCaughtIds];
    // Anti-tribute check
    for (const giverId of givers) {
      const giver = this.getPlayer(giverId);
      if (!giver) continue;
      const jokers = checkAntiTribute(giver.hand, this.config.deckMode);
      if (jokers) {
        this.tribute = {
          givers,
          receivers: [],
          returnPickOrder: [],
          tributePool: [],
          returnPool: [],
          submittedGivers: new Set(),
          submittedReturners: new Set(),
          pickIndex: 0,
          returnPickIndex: 0,
          antiTributePlayerId: giver.id,
          antiTributeCards: jokers,
        };
        this.pushAnnouncement(`${giver.name} 亮出王牌抗贡成功！直接由大贡先出牌`);
        this.recordEvent('TRIBUTE', `${giver.name} 亮出王牌抗贡成功`, { player: giver, cards: jokers });
        this.enterPlaying(defaultLeaderId);
        return;
      }
    }

    // Determine receivers
    let receivers: string[];
    if (this.config.mode === 'SOLO') {
      receivers = [this.prevFinishOrder[0]];
    } else {
      const winnerTeam = this.getPlayer(this.prevFinishOrder[0])!.team;
      receivers = this.prevFinishOrder
        .filter((id) => this.getPlayer(id)?.team === winnerTeam)
        .slice(0, givers.length);
    }

    this.tribute = {
      givers,
      receivers,
      returnPickOrder: [],
      tributePool: [],
      returnPool: [],
      submittedGivers: new Set(),
      submittedReturners: new Set(),
      pickIndex: 0,
      returnPickIndex: 0,
    };

    this.phase = 'TRIBUTE_GIVE';
    this.pushAnnouncement(`进入上贡阶段：${givers.map((id) => this.getPlayer(id)?.name).join('、')} 需上贡最大单张`);
    this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributeGive());
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handleTributeGive(playerId: string, cardId: string): void {
    if (this.phase !== 'TRIBUTE_GIVE' || !this.tribute) throw new Error('当前不在上贡阶段');
    if (!this.tribute.givers.includes(playerId)) throw new Error('你不需要上贡');
    if (this.tribute.submittedGivers.has(playerId)) throw new Error('你已提交贡牌');

    const player = this.getPlayer(playerId)!;
    const maxCards = getMaxSingleCards(player.hand, this.currentHuiRank);
    const chosen = maxCards.find((c) => c.id === cardId);
    if (!chosen) throw new Error('必须上贡手中最大的单张');

    player.hand = player.hand.filter((c) => c.id !== chosen.id);
    this.tribute.submittedGivers.add(playerId);
    this.tribute.tributePool.push({ card: chosen, fromPlayerId: playerId });
    this.touchActivity();
    this.pushAnnouncement(`${player.name} 上贡了 ${formatRank(chosen.rank)}`);
    this.recordEvent('TRIBUTE', `${player.name} 上贡`, { player, cards: [chosen] });

    if (this.tribute.submittedGivers.size === this.tribute.givers.length) {
      this.clearPhaseTimer();
      // If only 1 card in pool, auto-pick for the single receiver
      if (this.tribute.receivers.length === 1) {
        const receiver = this.getPlayer(this.tribute.receivers[0])!;
        const entry = this.tribute.tributePool[0];
        entry.pickedByPlayerId = receiver.id;
        receiver.hand = sortHand([...receiver.hand, entry.card], this.currentHuiRank);
        this.enterTributeReturn();
      } else {
        this.phase = 'TRIBUTE_PICK';
        this.tribute.pickIndex = 0;
        this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributePick());
        this.broadcast();
        this.scheduleBotOrAutoAction();
      }
      return;
    }

    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private autoCompleteTributeGive(): void {
    if (this.phase !== 'TRIBUTE_GIVE' || !this.tribute) return;
    for (const giverId of this.tribute.givers) {
      if (!this.tribute.submittedGivers.has(giverId)) {
        const p = this.getPlayer(giverId)!;
        const maxCards = getMaxSingleCards(p.hand, this.currentHuiRank);
        if (maxCards.length > 0) {
          this.handleTributeGive(giverId, maxCards[0].id);
        }
      }
    }
  }

  handleTributePick(playerId: string, cardId: string): void {
    if (this.phase !== 'TRIBUTE_PICK' || !this.tribute) throw new Error('当前不在取贡阶段');
    const currentReceiverId = this.tribute.receivers[this.tribute.pickIndex];
    if (playerId !== currentReceiverId) throw new Error('还没轮到你取贡');

    const entry = this.tribute.tributePool.find((e) => e.card.id === cardId && !e.pickedByPlayerId);
    if (!entry) throw new Error('该贡牌不可选');

    const receiver = this.getPlayer(playerId)!;
    entry.pickedByPlayerId = playerId;
    receiver.hand = sortHand([...receiver.hand, entry.card], this.currentHuiRank);
    this.tribute.pickIndex += 1;

    if (this.tribute.pickIndex >= this.tribute.receivers.length) {
      this.clearPhaseTimer();
      this.enterTributeReturn();
      return;
    }

    this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributePick());
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private autoCompleteTributePick(): void {
    if (this.phase !== 'TRIBUTE_PICK' || !this.tribute) return;
    const currentReceiverId = this.tribute.receivers[this.tribute.pickIndex];
    const remaining = this.tribute.tributePool.filter((e) => !e.pickedByPlayerId);
    if (currentReceiverId && remaining.length > 0) {
      remaining.sort(
        (a, b) =>
          getEffectiveRankPower(b.card.rank, this.currentHuiRank) -
          getEffectiveRankPower(a.card.rank, this.currentHuiRank)
      );
      this.handleTributePick(currentReceiverId, remaining[0].card.id);
    }
  }

  private enterTributeReturn(): void {
    this.phase = 'TRIBUTE_RETURN';
    this.pushAnnouncement('大贡队取贡完成，请各还一张任意手牌');
    this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributeReturn());
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handleTributeReturn(playerId: string, cardId: string): void {
    if (this.phase !== 'TRIBUTE_RETURN' || !this.tribute) throw new Error('当前不在还贡阶段');
    if (!this.tribute.receivers.includes(playerId)) throw new Error('你不需要还贡');
    if (this.tribute.submittedReturners.has(playerId)) throw new Error('你已提交还贡牌');

    const player = this.getPlayer(playerId)!;
    const card = player.hand.find((c) => c.id === cardId);
    if (!card) throw new Error('手牌中不存在该牌');

    player.hand = player.hand.filter((c) => c.id !== card.id);
    this.tribute.submittedReturners.add(playerId);
    this.tribute.returnPool.push({ card, fromPlayerId: playerId });
    this.touchActivity();
    this.pushAnnouncement(`${player.name} 还贡了 ${formatRank(card.rank)}`);
    this.recordEvent('TRIBUTE', `${player.name} 还贡`, { player, cards: [card] });

    if (this.tribute.submittedReturners.size === this.tribute.receivers.length) {
      this.clearPhaseTimer();
      this.computeReturnPickOrder();
      if (this.tribute.returnPickOrder.length === 1) {
        const giver = this.getPlayer(this.tribute.returnPickOrder[0])!;
        const entry = this.tribute.returnPool[0];
        entry.pickedByPlayerId = giver.id;
        giver.hand = sortHand([...giver.hand, entry.card], this.currentHuiRank);
        this.finishTributePhase();
      } else {
        this.phase = 'TRIBUTE_RETURN_PICK';
        this.tribute.returnPickIndex = 0;
        this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributeReturnPick());
        this.broadcast();
        this.scheduleBotOrAutoAction();
      }
      return;
    }

    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private autoCompleteTributeReturn(): void {
    if (this.phase !== 'TRIBUTE_RETURN' || !this.tribute) return;
    for (const recId of this.tribute.receivers) {
      if (!this.tribute.submittedReturners.has(recId)) {
        const p = this.getPlayer(recId)!;
        const minCard = getMinSingleCard(p.hand, this.currentHuiRank);
        if (minCard) this.handleTributeReturn(recId, minCard.id);
      }
    }
  }

  private computeReturnPickOrder(): void {
    if (!this.tribute) return;
    const n = this.players.length;
    const firstSeat = this.prevFirstFinisherId ? (this.getPlayer(this.prevFirstFinisherId)?.seat ?? 0) : 0;
    const hui = this.currentHuiRank;

    const tributePowerByGiver = new Map<string, number>();
    for (const entry of this.tribute.tributePool) {
      tributePowerByGiver.set(entry.fromPlayerId, getEffectiveRankPower(entry.card.rank, hui));
    }

    this.tribute.returnPickOrder = [...this.tribute.givers].sort((a, b) => {
      // 1. Larger tribute card picks first
      const powerDiff = (tributePowerByGiver.get(b) ?? 0) - (tributePowerByGiver.get(a) ?? 0);
      if (powerDiff !== 0) return powerDiff;
      // 2. Fewer remaining cards at end of previous round picks first
      const remDiff = (this.prevRemainingCounts[a] ?? 99) - (this.prevRemainingCounts[b] ?? 99);
      if (remDiff !== 0) return remDiff;
      // 3. Closer clockwise distance from first finisher
      const seatA = this.getPlayer(a)?.seat ?? 0;
      const seatB = this.getPlayer(b)?.seat ?? 0;
      const distA = (seatA - firstSeat + n) % n;
      const distB = (seatB - firstSeat + n) % n;
      return distA - distB;
    });
  }

  handleTributeReturnPick(playerId: string, cardId: string): void {
    if (this.phase !== 'TRIBUTE_RETURN_PICK' || !this.tribute) throw new Error('当前不在取还贡阶段');
    const currentGiverId = this.tribute.returnPickOrder[this.tribute.returnPickIndex];
    if (playerId !== currentGiverId) throw new Error('还没轮到你取还贡牌');

    const entry = this.tribute.returnPool.find((e) => e.card.id === cardId && !e.pickedByPlayerId);
    if (!entry) throw new Error('该还贡牌不可选');

    const giver = this.getPlayer(playerId)!;
    entry.pickedByPlayerId = playerId;
    giver.hand = sortHand([...giver.hand, entry.card], this.currentHuiRank);
    this.tribute.returnPickIndex += 1;

    if (this.tribute.returnPickIndex >= this.tribute.returnPickOrder.length) {
      this.clearPhaseTimer();
      this.finishTributePhase();
      return;
    }

    this.startPhaseTimeout(this.config.turnTimeoutSec || 30, () => this.autoCompleteTributeReturnPick());
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private autoCompleteTributeReturnPick(): void {
    if (this.phase !== 'TRIBUTE_RETURN_PICK' || !this.tribute) return;
    const currentGiverId = this.tribute.returnPickOrder[this.tribute.returnPickIndex];
    const remaining = this.tribute.returnPool.filter((e) => !e.pickedByPlayerId);
    if (currentGiverId && remaining.length > 0) {
      remaining.sort(
        (a, b) =>
          getEffectiveRankPower(b.card.rank, this.currentHuiRank) -
          getEffectiveRankPower(a.card.rank, this.currentHuiRank)
      );
      this.handleTributeReturnPick(currentGiverId, remaining[0].card.id);
    }
  }

  private finishTributePhase(): void {
    if (!this.tribute) return;
    const givers = this.tribute.givers;
    if (givers.length === 1) {
      const leader = this.getPlayer(givers[0])!;
      this.pushAnnouncement(`上贡/还贡完成，由上贡玩家 ${leader.name} 先出牌`);
      this.enterPlaying(leader.id);
      return;
    }

    // Multiple givers -> enter "商量先手" (NEGOTIATE_LEAD)
    const timeoutSec = this.config.negotiateTimeoutSec || 15;
    const stances: Record<string, NegotiateStance> = {};
    for (const id of givers) {
      stances[id] = 'UNDECIDED';
    }
    this.negotiate = {
      eligiblePlayerIds: [...givers],
      stances,
      recommendations: {},
      messages: [],
      deadlineAt: Date.now() + timeoutSec * 1000,
    };
    this.phase = 'NEGOTIATE_LEAD';
    this.pushAnnouncement('上贡完成，上贡方正在商量由谁先出牌…');
    this.startPhaseTimeout(timeoutSec, () => this.resolveNegotiateFallback());
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handleNegotiateStance(playerId: string, stance: NegotiateStance): void {
    if (this.phase !== 'NEGOTIATE_LEAD' || !this.negotiate) throw new Error('当前不在商量先手阶段');
    if (!this.negotiate.eligiblePlayerIds.includes(playerId)) throw new Error('只有上贡玩家可以参与商量');
    this.negotiate.stances[playerId] = stance;
    this.checkNegotiateConsensus();
  }

  handleNegotiateRecommend(playerId: string, targetPlayerId: string): void {
    if (this.phase !== 'NEGOTIATE_LEAD' || !this.negotiate) throw new Error('当前不在商量先手阶段');
    if (!this.negotiate.eligiblePlayerIds.includes(playerId)) throw new Error('只有上贡玩家可以参与商量');
    if (!this.negotiate.eligiblePlayerIds.includes(targetPlayerId)) throw new Error('推荐目标必须是上贡玩家');
    this.negotiate.recommendations[playerId] = targetPlayerId;
    if (targetPlayerId !== playerId) {
      this.negotiate.stances[playerId] = 'YIELD';
    } else {
      this.negotiate.stances[playerId] = 'WANT_LEAD';
    }
    this.checkNegotiateConsensus();
  }

  handleNegotiateChat(playerId: string, text: string): void {
    if (this.phase !== 'NEGOTIATE_LEAD' || !this.negotiate) throw new Error('当前不在商量先手阶段');
    if (!this.negotiate.eligiblePlayerIds.includes(playerId)) throw new Error('只有上贡玩家可以队内发言');
    const clean = text.trim().slice(0, 60);
    if (!clean) return;
    this.negotiate.messages.push({ playerId, text: clean, timestamp: Date.now() });
    if (this.negotiate.messages.length > 20) this.negotiate.messages.shift();
    this.broadcast();
  }

  private checkNegotiateConsensus(): void {
    if (!this.negotiate) return;
    const ids = this.negotiate.eligiblePlayerIds;
    const wantLead = ids.filter((id) => this.negotiate!.stances[id] === 'WANT_LEAD');
    const othersAllYield = ids
      .filter((id) => !wantLead.includes(id))
      .every((id) => this.negotiate!.stances[id] === 'YIELD');

    if (wantLead.length === 1 && othersAllYield) {
      this.clearPhaseTimer();
      const leader = this.getPlayer(wantLead[0])!;
      this.negotiate = null;
      this.pushAnnouncement(`上贡方商量完成，由 ${leader.name} 先出牌`);
      this.recordEvent('NEGOTIATE', `上贡方商量完成，由 ${leader.name} 先出牌`, { player: leader });
      this.enterPlaying(leader.id);
      return;
    }

    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private resolveNegotiateFallback(): void {
    if (this.phase !== 'NEGOTIATE_LEAD' || !this.negotiate) return;
    const ids = this.negotiate.eligiblePlayerIds;
    const wantLead = ids.filter((id) => this.negotiate!.stances[id] === 'WANT_LEAD');
    const chosenId =
      wantLead.length === 1
        ? wantLead[0]
        : (this.tribute?.returnPickOrder[0] ?? ids[0]);
    const leader = this.getPlayer(chosenId)!;
    this.negotiate = null;
    this.pushAnnouncement(`商量时间到，由 ${leader.name} 先出牌`);
    this.recordEvent('NEGOTIATE', `商量时间到，由 ${leader.name} 先出牌`, { player: leader });
    this.enterPlaying(leader.id);
  }

  private enterPlaying(leaderId: string): void {
    this.phase = 'PLAYING';
    this.playSubPhase = 'TURN_NORMAL';
    this.currentTurnPlayerId = leaderId;
    this.lastPlay = null;
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.interceptClosed = true;
    this.extendNotice = false;
    this.scheduleTurnTimer();
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private scheduleTurnTimer(): void {
    this.clearPhaseTimer();
    if (this.phase !== 'PLAYING' || this.playSubPhase !== 'TURN_NORMAL') return;
    if (this.config.turnTimeoutSec <= 0) return;

    const currentPlayer = this.currentTurnPlayerId ? this.getPlayer(this.currentTurnPlayerId) : undefined;
    if (
      currentPlayer &&
      !currentPlayer.isBot &&
      !currentPlayer.autoPlay &&
      currentPlayer.hand.length > 0 &&
      this.lastPlay !== null &&
      this.lastPlay.playerId !== currentPlayer.id
    ) {
      const hints = findHints(
        currentPlayer.hand,
        this.lastPlay.combo,
        this.currentHuiRank,
        this.config.enable33568
      );
      if (hints.length === 0) {
        const autoPassSec = Math.min(4, this.config.turnTimeoutSec);
        this.startPhaseTimeout(autoPassSec, () => this.handleAutoPassTimeout(currentPlayer.id));
        this.autoPassActive = true;
        return;
      }
    }

    this.startPhaseTimeout(this.config.turnTimeoutSec, () => this.handleTurnTimeout());
  }

  private handleAutoPassTimeout(expectedPlayerId: string): void {
    if (
      this.phase !== 'PLAYING' ||
      this.playSubPhase !== 'TURN_NORMAL' ||
      this.currentTurnPlayerId !== expectedPlayerId ||
      !this.lastPlay
    ) {
      return;
    }
    const player = this.getPlayer(expectedPlayerId);
    if (!player || player.hand.length === 0) return;
    this.pushAnnouncement(`${player.name} 无牌可出，自动不出`);
    this.handlePass(player.id);
  }

  private startPhaseTimeout(seconds: number, cb: () => void): void {
    this.clearPhaseTimer();
    const ms = Math.max(100, seconds * 1000);
    this.deadlineAt = Date.now() + ms;
    this.phaseTimer = setTimeout(() => {
      this.phaseTimer = null;
      this.deadlineAt = null;
      this.autoPassActive = false;
      try {
        cb();
      } catch (err) {
        console.error(`[GameRoom ${this.roomId}] phaseTimer error:`, err);
        // Defensive recovery if intercept window callback ever fails
        if (this.phase === 'PLAYING' && this.playSubPhase === 'INTERCEPT_WINDOW') {
          this.playSubPhase = 'TURN_NORMAL';
          this.interceptClosed = true;
          this.extendNotice = false;
          this.scheduleTurnTimer();
          this.broadcast();
          this.scheduleBotOrAutoAction();
        }
      }
    }, ms);
  }

  handlePlayCards(playerId: string, cardIds: string[]): void {
    if (this.phase !== 'PLAYING') throw new Error('当前不在出牌阶段');
    if (this.playSubPhase !== 'TURN_NORMAL') throw new Error('抢点/点岔窗口内不能正常出牌');
    if (this.currentTurnPlayerId !== playerId) throw new Error('还没轮到你出牌');

    const player = this.getPlayer(playerId)!;
    const cards = this.extractCardsFromHand(player, cardIds);
    const combo = evaluateCombo(cards, this.currentHuiRank, this.config.enable33568);
    if (!combo) throw new Error('不合法的牌型');

    if (this.lastPlay && this.lastPlay.playerId !== playerId) {
      if (!canBeat(combo, this.lastPlay.combo)) {
        throw new Error('打出的牌无法压制上一手');
      }
    }

    // Commit play
    const cardSet = new Set(cardIds);
    player.hand = player.hand.filter((c) => !cardSet.has(c.id));
    player.lastAction = `出牌`;
    this.touchActivity();
    this.playSeq += 1;
    this.lastPlay = { playSeq: this.playSeq, playerId, combo };
    this.recordEvent('PLAY', `${player.name} 出牌`, { player, comboType: combo.type, cards });
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.extendNotice = false;
    this.clearPhaseTimer();

    // Check finish & round end
    if (player.hand.length === 0) {
      this.recordPlayerFinished(player);
      if (this.checkAndFinalizeRound()) return;
    }

    // Advance turn to next active player
    const nextPlayer = this.findNextActivePlayer(player.seat);
    this.currentTurnPlayerId = nextPlayer ? nextPlayer.id : null;

    // Open intercept window ONLY if non-joker single (ordinary pair cannot be 点)
    if (isInterceptableCombo(combo, false) && this.config.interceptWindowSec > 0) {
      this.interceptClosed = false;
      this.playSubPhase = 'INTERCEPT_WINDOW';
      this.startPhaseTimeout(this.config.interceptWindowSec, () => {
        if (this.phase === 'PLAYING' && this.playSubPhase === 'INTERCEPT_WINDOW') {
          this.playSubPhase = 'TURN_NORMAL';
          this.interceptClosed = true;
          this.extendNotice = false;
          this.scheduleTurnTimer();
          this.broadcast();
          this.scheduleBotOrAutoAction();
        }
      });
    } else {
      this.interceptClosed = true;
      this.playSubPhase = 'TURN_NORMAL';
      this.scheduleTurnTimer();
    }

    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handlePass(playerId: string): void {
    if (this.phase !== 'PLAYING') throw new Error('当前不在出牌阶段');
    if (this.playSubPhase !== 'TURN_NORMAL') throw new Error('抢点窗口内不能不出');
    if (this.currentTurnPlayerId !== playerId) throw new Error('还没轮到你');
    if (!this.lastPlay) throw new Error('自由领出时不能不出');

    const player = this.getPlayer(playerId)!;
    player.lastAction = '不出';
    this.touchActivity();
    this.recordEvent('PASS', `${player.name} 不出`, { player });
    // Rule 5.3.4: once next player passes, intercept opportunity for that play closes permanently
    this.interceptClosed = true;
    this.extendNotice = false;
    this.passedPlayerIds.add(playerId);
    this.clearPhaseTimer();

    // Check if trick ended (all other remaining active players have passed)
    const activeOthers = this.players.filter((p) => p.hand.length > 0 && p.id !== this.lastPlay!.playerId);
    const allPassed = activeOthers.every((p) => this.passedPlayerIds.has(p.id));

    if (allPassed) {
      this.resolveTrickWinner(this.lastPlay.playerId);
      return;
    }

    const nextPlayer = this.findNextActivePlayer(player.seat);
    this.currentTurnPlayerId = nextPlayer ? nextPlayer.id : null;
    this.scheduleTurnTimer();
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handleIntercept(playerId: string, playSeq: number, cardIds: string[]): void {
    if (this.phase !== 'PLAYING' || !this.lastPlay) throw new Error('当前不能点/岔');
    if (this.lastPlay.playSeq !== playSeq) throw new Error('点/岔目标已过期');
    if (this.interceptClosed) throw new Error('该手牌的点/岔机会已关闭');
    if (this.lastPlay.playerId === playerId) throw new Error('不能连续点/岔自己的牌');

    const player = this.getPlayer(playerId)!;
    if (player.hand.length === 0) throw new Error('你已出完手牌');

    const cards = this.extractCardsFromHand(player, cardIds);
    const inChain = this.playSubPhase === 'INTERCEPT_CHAIN';
    const kind = checkIntercept(cards, this.lastPlay.combo, inChain);
    if (!kind) throw new Error('不满足点/岔条件');

    const combo = evaluateCombo(cards, this.currentHuiRank, this.config.enable33568)!;
    const cardSet = new Set(cardIds);
    player.hand = player.hand.filter((c) => !cardSet.has(c.id));
    player.lastAction = kind === 'CHA' ? '岔！' : '点！';

    this.playSeq += 1;
    this.lastPlay = { playSeq: this.playSeq, playerId, combo, interceptKind: kind };
    this.touchActivity();
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.extendNotice = false;
    this.playSubPhase = 'INTERCEPT_CHAIN';
    this.currentTurnPlayerId = null;
    this.clearPhaseTimer();
    const interceptText = `${player.name} ${kind === 'CHA' ? '岔' : '点'}了 ${formatRank(cards[0].rank)}！`;
    this.pushAnnouncement(interceptText);
    this.recordEvent('INTERCEPT', interceptText, { player, comboType: combo.type, interceptKind: kind, cards });

    if (player.hand.length === 0) {
      this.recordPlayerFinished(player);
      if (this.checkAndFinalizeRound()) return;
    }

    // Players cannot act during the cooldown, so add it on top of the full window
    const chainWindowSec = (this.config.interceptWindowSec || 3) + this.interceptCooldownMs / 1000;
    this.startPhaseTimeout(chainWindowSec, () => {
      if (this.phase === 'PLAYING' && this.playSubPhase === 'INTERCEPT_CHAIN' && this.lastPlay) {
        this.resolveTrickWinner(this.lastPlay.playerId);
      }
    });

    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  handleSkipIntercept(playerId: string, playSeq: number): void {
    if (this.phase !== 'PLAYING' || !this.lastPlay) return;
    if (this.lastPlay.playSeq !== playSeq || this.interceptClosed) return;
    if (this.lastPlay.playerId === playerId) return;

    this.touchActivity();
    this.skippedInterceptPlayerIds.add(playerId);

    // If no remaining active player has an unskipped playable intercept, end the window immediately!
    const inChain = this.playSubPhase === 'INTERCEPT_CHAIN';
    const anyoneElseCanIntercept = this.players.some(
      (p) =>
        p.id !== this.lastPlay!.playerId &&
        p.hand.length > 0 &&
        !this.skippedInterceptPlayerIds.has(p.id) &&
        findPlayableIntercepts(p.hand, this.lastPlay!.combo, inChain).length > 0
    );

    if (!anyoneElseCanIntercept) {
      this.clearPhaseTimer();
      this.extendNotice = false;
      if (this.playSubPhase === 'INTERCEPT_CHAIN') {
        this.resolveTrickWinner(this.lastPlay.playerId);
        return;
      }
      if (this.playSubPhase === 'INTERCEPT_WINDOW') {
        this.playSubPhase = 'TURN_NORMAL';
        this.interceptClosed = true;
        this.scheduleTurnTimer();
        this.broadcast();
        this.scheduleBotOrAutoAction();
        return;
      }
    }

    this.broadcast();
  }

  handleExtendIntercept(playerId: string, playSeq: number): void {
    if (!this.config.enableExtend) throw new Error('本房间未开启思考延长');
    if (this.phase !== 'PLAYING' || !this.lastPlay) throw new Error('当前不能使用延长');
    if (this.lastPlay.playSeq !== playSeq) throw new Error('目标牌已变化');
    if (this.interceptClosed) throw new Error('点/岔机会已关闭');
    if (this.lastPlay.playerId === playerId) throw new Error('出牌者不能对自己的牌使用延长');

    const player = this.getPlayer(playerId)!;
    if (player.hand.length === 0) throw new Error('你已出完手牌');
    if (player.extendRemaining <= 0) throw new Error('本场延长次数已用完');
    const inChain = this.playSubPhase === 'INTERCEPT_CHAIN';
    if (findPlayableIntercepts(player.hand, this.lastPlay.combo, inChain).length === 0) {
      throw new Error('手中没有可用的点/岔，不能使用延长');
    }

    player.extendRemaining -= 1;
    this.extendNotice = true;

    const wasChain = this.playSubPhase === 'INTERCEPT_CHAIN';
    this.playSubPhase = wasChain ? 'INTERCEPT_CHAIN' : 'INTERCEPT_WINDOW';
    this.pushAnnouncement('有人正在思考是否点/岔…（窗口刷新为 10 秒）');

    this.startPhaseTimeout(this.config.extendSec || 10, () => {
      if (this.phase !== 'PLAYING') return;
      this.extendNotice = false;
      if (this.playSubPhase === 'INTERCEPT_CHAIN' && this.lastPlay) {
        this.resolveTrickWinner(this.lastPlay.playerId);
      } else if (this.playSubPhase === 'INTERCEPT_WINDOW') {
        this.playSubPhase = 'TURN_NORMAL';
        this.interceptClosed = true;
        this.scheduleTurnTimer();
        this.broadcast();
        this.scheduleBotOrAutoAction();
      }
    });

    this.broadcast();
  }

  private resolveTrickWinner(winnerId: string): void {
    const winner = this.getPlayer(winnerId)!;
    let nextLeader: InternalPlayer | null = null;

    if (winner.hand.length > 0) {
      nextLeader = winner;
    } else {
      // 接风 (Section 6.2)
      if (this.config.mode === 'TEAM') {
        nextLeader = this.findNextActivePlayer(winner.seat, winner.team);
        if (nextLeader) {
          this.pushAnnouncement(`${winner.name} 出完接风！由队友 ${nextLeader.name} 自由领出`);
        }
      } else {
        nextLeader = this.findNextActivePlayer(winner.seat);
        if (nextLeader) {
          this.pushAnnouncement(`${winner.name} 出完接风！由 ${nextLeader.name} 自由领出`);
        }
      }
    }

    this.lastPlay = null;
    this.passedPlayerIds.clear();
    this.skippedInterceptPlayerIds.clear();
    this.interceptClosed = true;
    this.extendNotice = false;
    this.playSubPhase = 'TURN_NORMAL';
    this.currentTurnPlayerId = nextLeader ? nextLeader.id : null;
    for (const p of this.players) {
      if (p.hand.length > 0) p.lastAction = undefined;
    }

    this.scheduleTurnTimer();
    this.broadcast();
    this.scheduleBotOrAutoAction();
  }

  private recordPlayerFinished(player: InternalPlayer): void {
    this.finishOrder.push(player.id);
    player.finishedOrder = this.finishOrder.length;
    this.pushAnnouncement(`${player.name} 出完手牌！（第 ${player.finishedOrder} 名）`);
  }

  private checkAndFinalizeRound(): boolean {
    if (this.config.mode === 'SOLO') {
      const remaining = this.players.filter((p) => p.hand.length > 0);
      if (remaining.length <= 1) {
        if (remaining.length === 1) {
          this.finishOrder.push(remaining[0].id);
          remaining[0].finishedOrder = this.finishOrder.length;
        }
        this.finalizeSoloRound();
        return true;
      }
      return false;
    }

    // TEAM mode: round ends immediately when all members of one team have 0 cards
    const team0Rem = this.players.filter((p) => p.team === 0 && p.hand.length > 0);
    const team1Rem = this.players.filter((p) => p.team === 1 && p.hand.length > 0);
    if (team0Rem.length === 0 || team1Rem.length === 0) {
      this.finalizeTeamRound(team0Rem, team1Rem);
      return true;
    }
    return false;
  }

  private finalizeSoloRound(): void {
    this.clearTimers();
    const n = this.players.length;
    const pointsTable = getSoloPointsTable(n);
    const soloPointsAwarded: Record<string, number> = {};
    const targetScore = this.config.soloTargetScore ?? getDefaultSoloTargetScore(n);

    let matchWinnerPlayerId: string | undefined;
    this.finishOrder.forEach((id, idx) => {
      const pts = pointsTable[idx] ?? 1;
      soloPointsAwarded[id] = pts;
      const p = this.getPlayer(id)!;
      p.soloScore += pts;
      if (!matchWinnerPlayerId && p.soloScore >= targetScore) {
        matchWinnerPlayerId = p.id;
      }
    });

    this.prevFirstFinisherId = this.finishOrder[0];
    this.prevFinishOrder = [...this.finishOrder];
    this.prevCaughtIds = [this.finishOrder[this.finishOrder.length - 1]];
    this.prevRemainingCounts = {};
    for (const p of this.players) {
      this.prevRemainingCounts[p.id] = p.hand.length;
    }

    const firstPlayer = this.getPlayer(this.finishOrder[0])!;
    this.lastRoundSummary = {
      roundNumber: this.roundNumber,
      finishOrder: [...this.finishOrder],
      caughtPlayerIds: [...this.prevCaughtIds],
      soloPointsAwarded,
      matchWinnerPlayerId,
      headline: matchWinnerPlayerId
        ? `🏆 ${this.getPlayer(matchWinnerPlayerId)!.name} 达到目标分，赢得整局比赛！`
        : `${firstPlayer.name} 获得本场第一名（+${soloPointsAwarded[firstPlayer.id]} 分）`,
    };

    this.phase = matchWinnerPlayerId ? 'MATCH_END' : 'ROUND_END';
    this.recordEvent('ROUND_END', this.lastRoundSummary.headline);
    this.flushHistory('ACTIVE');
    this.broadcast();
  }

  private finalizeTeamRound(team0Rem: InternalPlayer[], team1Rem: InternalPlayer[]): void {
    this.clearTimers();
    const teamSize = this.players.length / 2;
    const firstFinisher = this.getPlayer(this.finishOrder[0])!;
    const firstFinisherTeam = firstFinisher.team;
    const finishedTeam: TeamId = team0Rem.length === 0 ? 0 : 1;

    let caughtPlayers: InternalPlayer[] = [];
    if (finishedTeam === firstFinisherTeam) {
      caughtPlayers = finishedTeam === 0 ? team1Rem : team0Rem;
    } else {
      // Opponent finished first, but head finisher was on the other team -> 0 caught, 0 upgrade
      caughtPlayers = [];
    }

    this.prevRemainingCounts = {};
    for (const p of this.players) {
      this.prevRemainingCounts[p.id] = p.hand.length;
    }
    this.prevFirstFinisherId = firstFinisher.id;
    this.prevFinishOrder = [...this.finishOrder];
    this.prevCaughtIds = caughtPlayers.map((p) => p.id);

    const res = resolveTeamRoundProgression(
      this.teamProgress!,
      firstFinisherTeam,
      caughtPlayers.length,
      teamSize
    );
    this.teamProgress = res.nextProgress;

    const teamLabel = firstFinisherTeam === 0 ? '红队' : '蓝队';
    let headline = '';
    if (res.wonMatch) {
      headline = `🏆 ${teamLabel} 过 A 成功，赢得整局比赛！`;
    } else if (res.gouHuiLaiSucceeded) {
      headline = `🔥 ${teamLabel} 全抓对手，成功「勾回来」回到 J！`;
    } else if (res.gouHuiLaiTriggered) {
      const fallenLabel = firstFinisherTeam === 0 ? '蓝队' : '红队';
      headline = `💥 ${teamLabel} 全抓反杀！${fallenLabel} 退回 3，下场免贡「勾回来」打 3！`;
    } else if (caughtPlayers.length > 0) {
      headline = `${teamLabel} 抓住 ${caughtPlayers.length} 人${res.levelDelta > 0 ? `，升至 ${formatRank(this.teamProgress.levels[firstFinisherTeam])}` : '（关卡未全抓，不升级）'}`;
    } else {
      headline = `对方先出完，${teamLabel} 保住大贡优先权（本场无人被抓，不升级）`;
    }

    this.lastRoundSummary = {
      roundNumber: this.roundNumber,
      finishOrder: [...this.finishOrder],
      caughtPlayerIds: [...this.prevCaughtIds],
      winningTeam: firstFinisherTeam,
      levelDelta: res.levelDelta,
      gouHuiLaiTriggered: res.gouHuiLaiTriggered,
      gouHuiLaiSucceeded: res.gouHuiLaiSucceeded,
      matchWinnerTeam: res.matchWinnerTeam,
      headline,
    };

    this.phase = res.wonMatch ? 'MATCH_END' : 'ROUND_END';
    this.recordEvent('ROUND_END', this.lastRoundSummary.headline);
    this.flushHistory('ACTIVE');
    this.broadcast();
  }

  private handleTurnTimeout(): void {
    if (this.phase !== 'PLAYING' || this.playSubPhase !== 'TURN_NORMAL' || !this.currentTurnPlayerId) return;
    const player = this.getPlayer(this.currentTurnPlayerId);
    if (!player || player.hand.length === 0) return;

    if (!this.lastPlay) {
      const playerInfos: AiPlayerInfo[] = this.players.map((pl) => ({
        id: pl.id,
        seat: pl.seat,
        team: pl.team,
        handCount: pl.hand.length,
      }));
      const smart = chooseSmartPlay({
        me: playerInfos[player.seat],
        hand: player.hand,
        players: playerInfos,
        isTeamMode: this.config.mode === 'TEAM',
        huiRank: this.currentHuiRank,
        enable33568: this.config.enable33568,
        lastPlay: null,
        inInterceptChain: false,
      });
      if (smart && smart.length > 0) {
        this.handlePlayCards(player.id, smart);
        return;
      }
      const min = getMinSingleCard(player.hand, this.currentHuiRank);
      if (min) this.handlePlayCards(player.id, [min.id]);
    } else {
      this.handlePass(player.id);
    }
  }

  private scheduleBotOrAutoAction(): void {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }

    let delayMs = this.botDelayMs;
    const now = Date.now();
    if (
      this.phase === 'PLAYING' &&
      this.playSubPhase === 'TURN_NORMAL' &&
      this.lastPlay === null &&
      this.dealAnimEndsAt > now
    ) {
      delayMs = (this.dealAnimEndsAt - now) + this.botDelayMs;
    } else if (this.phase === 'PLAYING' && this.playSubPhase === 'INTERCEPT_CHAIN') {
      // AI waits out the cooldown too, otherwise it acts just as the players' button unlocks
      delayMs = this.interceptCooldownMs + this.botDelayMs;
    }

    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      try {
        this.runBotStep();
      } catch (err) {
        console.error(`[GameRoom ${this.roomId}] botTimer error:`, err);
      }
    }, delayMs);
  }

  /** Exposed for deterministic fast simulation in tests */
  stepBotNow(): void {
    this.runBotStep();
  }

  private runBotStep(): void {
    if (this.phase === 'TRIBUTE_GIVE' && this.tribute) {
      for (const id of this.tribute.givers) {
        const p = this.getPlayer(id);
        if (p && (p.isBot || p.autoPlay) && !this.tribute.submittedGivers.has(id)) {
          const maxCards = getMaxSingleCards(p.hand, this.currentHuiRank);
          if (maxCards.length > 0) {
            this.handleTributeGive(id, maxCards[0].id);
            return;
          }
        }
      }
      return;
    }

    if (this.phase === 'TRIBUTE_PICK' && this.tribute) {
      const id = this.tribute.receivers[this.tribute.pickIndex];
      const p = id ? this.getPlayer(id) : undefined;
      if (p && (p.isBot || p.autoPlay)) {
        this.autoCompleteTributePick();
      }
      return;
    }

    if (this.phase === 'TRIBUTE_RETURN' && this.tribute) {
      for (const id of this.tribute.receivers) {
        const p = this.getPlayer(id);
        if (p && (p.isBot || p.autoPlay) && !this.tribute.submittedReturners.has(id)) {
          const bestReturn = chooseSmartReturnTribute(p.hand, this.currentHuiRank, this.config.enable33568);
          if (bestReturn) {
            this.handleTributeReturn(id, bestReturn.id);
            return;
          }
        }
      }
      return;
    }

    if (this.phase === 'TRIBUTE_RETURN_PICK' && this.tribute) {
      const id = this.tribute.returnPickOrder[this.tribute.returnPickIndex];
      const p = id ? this.getPlayer(id) : undefined;
      if (p && (p.isBot || p.autoPlay)) {
        this.autoCompleteTributeReturnPick();
      }
      return;
    }

    if (this.phase === 'NEGOTIATE_LEAD' && this.negotiate) {
      const humanEligible = this.negotiate.eligiblePlayerIds.filter((id) => !this.getPlayer(id)?.isBot);
      // Rank eligible bots by hand strength so the strongest bot volunteers to lead
      let bestBotId: string | null = null;
      let bestBotScore = -Infinity;
      for (const id of this.negotiate.eligiblePlayerIds) {
        const p = this.getPlayer(id);
        if (p?.isBot) {
          const score = evaluateHandStructure(p.hand, this.currentHuiRank, this.config.enable33568).totalScore;
          if (score > bestBotScore) {
            bestBotScore = score;
            bestBotId = id;
          }
        }
      }
      for (const id of this.negotiate.eligiblePlayerIds) {
        const p = this.getPlayer(id);
        if (p?.isBot && this.negotiate.stances[id] === 'UNDECIDED') {
          if (humanEligible.length > 0) {
            this.handleNegotiateStance(id, 'YIELD');
          } else {
            this.handleNegotiateStance(id, id === bestBotId ? 'WANT_LEAD' : 'YIELD');
          }
          return;
        }
      }
      return;
    }

    // Active bot/autoplay 点/岔 during intercept windows
    if (
      this.phase === 'PLAYING' &&
      (this.playSubPhase === 'INTERCEPT_WINDOW' || this.playSubPhase === 'INTERCEPT_CHAIN') &&
      this.lastPlay &&
      !this.interceptClosed
    ) {
      const playerInfos: AiPlayerInfo[] = this.players.map((pl) => ({
        id: pl.id,
        seat: pl.seat,
        team: pl.team,
        handCount: pl.hand.length,
      }));
      for (const p of this.players) {
        if ((!p.isBot && !p.autoPlay) || p.id === this.lastPlay.playerId || p.hand.length === 0) continue;
        const interceptIds = chooseSmartIntercept({
          me: playerInfos[p.seat],
          hand: p.hand,
          players: playerInfos,
          isTeamMode: this.config.mode === 'TEAM',
          huiRank: this.currentHuiRank,
          enable33568: this.config.enable33568,
          lastPlay: { playerId: this.lastPlay.playerId, combo: this.lastPlay.combo },
          inInterceptChain: this.playSubPhase === 'INTERCEPT_CHAIN',
        });
        if (interceptIds) {
          this.handleIntercept(p.id, this.lastPlay.playSeq, interceptIds);
          return;
        }
      }
      return;
    }

    if (this.phase === 'PLAYING' && this.playSubPhase === 'TURN_NORMAL' && this.currentTurnPlayerId) {
      const p = this.getPlayer(this.currentTurnPlayerId);
      if (!p || (!p.isBot && !p.autoPlay)) return;

      const playerInfos: AiPlayerInfo[] = this.players.map((pl) => ({
        id: pl.id,
        seat: pl.seat,
        team: pl.team,
        handCount: pl.hand.length,
      }));

      const chosenIds = chooseSmartPlay({
        me: playerInfos[p.seat],
        hand: p.hand,
        players: playerInfos,
        isTeamMode: this.config.mode === 'TEAM',
        huiRank: this.currentHuiRank,
        enable33568: this.config.enable33568,
        lastPlay: this.lastPlay
          ? { playerId: this.lastPlay.playerId, combo: this.lastPlay.combo }
          : null,
        inInterceptChain: false,
      });

      if (chosenIds && chosenIds.length > 0) {
        this.handlePlayCards(p.id, chosenIds);
      } else if (this.lastPlay && this.lastPlay.playerId !== p.id) {
        this.handlePass(p.id);
      } else {
        const min = getMinSingleCard(p.hand, this.currentHuiRank);
        if (min) this.handlePlayCards(p.id, [min.id]);
      }
    }
  }

  private extractCardsFromHand(player: InternalPlayer, cardIds: string[]): Card[] {
    if (cardIds.length === 0) throw new Error('请选择要打出的牌');
    const unique = new Set(cardIds);
    if (unique.size !== cardIds.length) throw new Error('存在重复牌 ID');
    const cards: Card[] = [];
    for (const id of cardIds) {
      const found = player.hand.find((c) => c.id === id);
      if (!found) throw new Error('手牌中不包含指定的牌');
      cards.push(found);
    }
    return cards;
  }

  private findNextActivePlayer(fromSeat: number, restrictTeam?: TeamId): InternalPlayer | null {
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromSeat + step) % n;
      const candidate = this.players[idx];
      if (candidate.hand.length > 0) {
        if (restrictTeam === undefined || candidate.team === restrictTeam) {
          return candidate;
        }
      }
    }
    return null;
  }

  projectForPlayer(viewerId: string): RoomSnapshot {
    const viewer = this.getPlayer(viewerId);
    const revealRemainingHands = this.phase === 'ROUND_END' || this.phase === 'MATCH_END';
    const hui = this.currentHuiRank;
    const publicPlayers: PublicPlayer[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      seat: p.seat,
      team: p.team,
      isHost: p.isHost,
      isBot: p.isBot,
      connected: p.connected,
      ready: p.ready,
      autoPlay: p.autoPlay,
      handCount: p.hand.length,
      finishedOrder: p.finishedOrder,
      extendRemaining: p.extendRemaining,
      soloScore: p.soloScore,
      lastAction: p.lastAction,
      ...(revealRemainingHands && p.hand.length > 0
        ? { remainingCards: sortHand(p.hand, hui) }
        : {}),
    }));

    let tributePublic: TributePublicState | null = null;
    if (this.tribute) {
      let currentActorId: string | null = null;
      if (this.phase === 'TRIBUTE_PICK') {
        currentActorId = this.tribute.receivers[this.tribute.pickIndex] ?? null;
      } else if (this.phase === 'TRIBUTE_RETURN_PICK') {
        currentActorId = this.tribute.returnPickOrder[this.tribute.returnPickIndex] ?? null;
      }
      tributePublic = {
        givers: this.tribute.givers,
        receivers: this.tribute.receivers,
        returnPickOrder: this.tribute.returnPickOrder,
        tributePool: this.tribute.tributePool,
        returnPool: this.tribute.returnPool,
        currentActorId,
        antiTributePlayerId: this.tribute.antiTributePlayerId,
        antiTributeCards: this.tribute.antiTributeCards,
        gouHuiLaiWaived: this.tribute.gouHuiLaiWaived,
      };
    }

    let negotiatePublic: NegotiatePublicState | null = null;
    if (this.negotiate) {
      const isEligible = this.negotiate.eligiblePlayerIds.includes(viewerId);
      negotiatePublic = {
        eligiblePlayerIds: this.negotiate.eligiblePlayerIds,
        deadlineAt: this.negotiate.deadlineAt,
        ...(isEligible
          ? {
              stances: { ...this.negotiate.stances },
              recommendations: { ...this.negotiate.recommendations },
              messages: [...this.negotiate.messages],
            }
          : {}),
      };
    }

    return {
      roomId: this.roomId,
      historyRecordId: this.historyRecordId,
      config: { ...this.config },
      phase: this.phase,
      playSubPhase: this.playSubPhase,
      roundNumber: this.roundNumber,
      players: publicPlayers,
      myPlayerId: viewerId,
      myHand: viewer ? [...viewer.hand] : [],
      teamProgress: this.teamProgress ? { ...this.teamProgress, levels: [...this.teamProgress.levels] as [any, any] } : null,
      currentTurnPlayerId: this.currentTurnPlayerId,
      lastPlay: this.lastPlay,
      passedPlayerIds: [...this.passedPlayerIds],
      skippedInterceptPlayerIds: [...this.skippedInterceptPlayerIds],
      interceptClosed: this.interceptClosed,
      extendNotice: this.extendNotice,
      autoPassActive: this.autoPassActive && viewerId === this.currentTurnPlayerId,
      deadlineAt: this.deadlineAt,
      tribute: tributePublic,
      negotiate: negotiatePublic,
      lastRoundSummary: this.lastRoundSummary,
      announcements: [...this.announcements],
      // Anti-card-counting: only expose play history after round/match ends or in lobby
      recentHistory:
        this.phase === 'ROUND_END' || this.phase === 'MATCH_END' || this.phase === 'LOBBY'
          ? this.historyEvents.slice(-200)
          : [],
    };
  }

  private broadcast(): void {
    this.onBroadcast(this);
  }
}
