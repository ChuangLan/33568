import { ClientMessage, RoomHistoryRecord, ServerMessage } from '@poker33568/shared';
import { WebSocket } from 'ws';
import { GameRoom } from './gameRoom';
import { HistoryStore } from './historyStore';

interface SocketSession {
  ws: WebSocket;
  roomId: string | null;
  playerId: string | null;
}

export interface AdminRoomInfo {
  roomId: string;
  historyRecordId: string;
  phase: GameRoom['phase'];
  roundNumber: number;
  mode: GameRoom['config']['mode'];
  deckMode: GameRoom['config']['deckMode'];
  huiRank: number | null;
  playerCount: number;
  humanCount: number;
  botCount: number;
  players: { id: string; name: string; seat: number; team: number; isBot: boolean; connected: boolean }[];
  createdAt: number;
  lastActivityAt: number;
  idleMinutes: number;
  eventCount: number;
}

/** New rooms are blocked this long after an update was cleared to start, in case the update fails. */
export const UPDATE_LOCK_MS = 2 * 60 * 1000;

export class RoomManager {
  readonly maxRooms: number;
  readonly idleTimeoutMs: number;
  readonly historyStore: HistoryStore;

  private rooms = new Map<string, GameRoom>();
  private sessions = new Map<WebSocket, SocketSession>();
  private playerSockets = new Map<string, WebSocket>();
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private updateLockedUntil = 0;

  constructor(options?: {
    maxRooms?: number;
    idleTimeoutMs?: number;
    historyStore?: HistoryStore;
    enableIdleSweep?: boolean;
  }) {
    this.maxRooms = options?.maxRooms ?? Number(process.env.MAX_ROOMS || 5);
    this.idleTimeoutMs = options?.idleTimeoutMs ?? Number(process.env.ROOM_IDLE_TIMEOUT_MS || 60 * 60 * 1000);
    this.historyStore = options?.historyStore ?? new HistoryStore();

    if (options?.enableIdleSweep !== false) {
      this.idleTimer = setInterval(() => {
        this.sweepIdleRooms();
      }, 60 * 1000);
      this.idleTimer.unref();
    }
  }

  destroy(): void {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    for (const room of this.rooms.values()) {
      room.destroy();
    }
    this.rooms.clear();
  }

  registerSocket(ws: WebSocket): void {
    this.sessions.set(ws, { ws, roomId: null, playerId: null });
    if (this.isUpdateLocked()) this.send(ws, { type: 'SERVER_UPDATING' });
  }

  handleDisconnect(ws: WebSocket): void {
    const session = this.sessions.get(ws);
    if (!session) return;
    this.sessions.delete(ws);

    if (session.roomId && session.playerId) {
      if (this.playerSockets.get(session.playerId) === ws) {
        this.playerSockets.delete(session.playerId);
        const room = this.rooms.get(session.roomId);
        room?.setConnection(session.playerId, false);
      }
    }
  }

  createRoomInternal(hostName: string, config?: Partial<GameRoom['config']>): { room: GameRoom; hostId: string; hostToken: string } {
    if (this.isUpdateLocked()) throw new Error('服务器正在更新，请稍候再创建房间');
    if (this.rooms.size >= this.maxRooms) {
      throw new Error(`服务器已达最大同时房间数上限（${this.maxRooms} 桌），请稍后再试或加入已有房间`);
    }
    const roomId = this.generateRoomId();
    const room = new GameRoom(
      roomId,
      (r) => this.broadcastRoom(r),
      config,
      {
        onHistoryFlush: (rec) => this.historyStore.save(rec),
      }
    );
    this.rooms.set(roomId, room);
    const player = room.addPlayer(hostName, false);
    return { room, hostId: player.id, hostToken: player.token };
  }

  closeRoom(roomId: string, reason: 'ADMIN' | 'IDLE_TIMEOUT' | 'SERVER_UPDATE'): boolean {
    const code = roomId.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return false;

    const now = Date.now();
    // Save full history before tearing down
    const record = room.exportHistoryRecord(reason, now);
    this.historyStore.save(record);

    const notice = {
      ADMIN: '房间已被管理员关闭，历史记录已保存',
      IDLE_TIMEOUT: '房间超过 1 小时无操作，已自动结束并保存历史记录',
      SERVER_UPDATE: '服务器正在更新，房间已关闭，请稍后重新创建',
    }[reason];

    for (const p of room.players) {
      if (p.isBot) continue;
      const ws = this.playerSockets.get(p.id);
      if (ws) {
        this.send(ws, { type: 'ERROR', code: 'ROOM_CLOSED', message: notice });
        const session = this.sessions.get(ws);
        if (session) {
          session.roomId = null;
          session.playerId = null;
        }
        this.playerSockets.delete(p.id);
      }
    }

    room.destroy();
    this.rooms.delete(code);
    return true;
  }

  sweepIdleRooms(now = Date.now()): string[] {
    const closed: string[] = [];
    for (const [roomId, room] of this.rooms.entries()) {
      if (now - room.lastActivityAt >= this.idleTimeoutMs) {
        this.closeRoom(roomId, 'IDLE_TIMEOUT');
        closed.push(roomId);
      }
    }
    return closed;
  }

  countActiveGames(now = Date.now()): number {
    return [...this.rooms.values()].filter((room) => room.isGameActive(now)).length;
  }

  /**
   * Called by the deploy script right before it replaces the server. If a game is running, nothing
   * changes. Otherwise the waiting rooms are closed, everyone is told, and no new room can be
   * created until the server is replaced. Checking and locking in one step means no game can start
   * in between.
   */
  prepareForUpdate(now = Date.now()): { ready: boolean; activeGames: number } {
    const activeGames = this.countActiveGames(now);
    if (activeGames > 0) return { ready: false, activeGames };

    this.updateLockedUntil = now + UPDATE_LOCK_MS;
    for (const roomId of [...this.rooms.keys()]) {
      this.closeRoom(roomId, 'SERVER_UPDATE');
    }
    for (const ws of this.sessions.keys()) {
      this.send(ws, { type: 'SERVER_UPDATING' });
    }
    return { ready: true, activeGames: 0 };
  }

  private isUpdateLocked(): boolean {
    return Date.now() < this.updateLockedUntil;
  }

  getAdminRoomsSummary(now = Date.now()): {
    maxRooms: number;
    activeCount: number;
    idleTimeoutMinutes: number;
    rooms: AdminRoomInfo[];
  } {
    const rooms: AdminRoomInfo[] = [];
    for (const room of this.rooms.values()) {
      const humanCount = room.players.filter((p) => !p.isBot).length;
      const botCount = room.players.length - humanCount;
      rooms.push({
        roomId: room.roomId,
        historyRecordId: room.historyRecordId,
        phase: room.phase,
        roundNumber: room.roundNumber,
        mode: room.config.mode,
        deckMode: room.config.deckMode,
        huiRank: room.currentHuiRank,
        playerCount: room.players.length,
        humanCount,
        botCount,
        players: room.players.map((p) => ({
          id: p.id,
          name: p.name,
          seat: p.seat,
          team: p.team,
          isBot: p.isBot,
          connected: p.connected,
        })),
        createdAt: room.createdAt,
        lastActivityAt: room.lastActivityAt,
        idleMinutes: Math.max(0, Math.floor((now - room.lastActivityAt) / 60000)),
        eventCount: room.historyEvents.length,
      });
    }
    rooms.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return {
      maxRooms: this.maxRooms,
      activeCount: rooms.length,
      idleTimeoutMinutes: Math.round(this.idleTimeoutMs / 60000),
      rooms,
    };
  }

  getHistoryById(
    id: string,
    isAdmin = false
  ): { record: RoomHistoryRecord | null; blockedMidGame?: boolean } {
    // Check live rooms first (by roomId or historyRecordId)
    for (const room of this.rooms.values()) {
      if (room.roomId === id.toUpperCase() || room.historyRecordId === id) {
        const isInProgress =
          room.phase !== 'LOBBY' && room.phase !== 'ROUND_END' && room.phase !== 'MATCH_END';
        if (isInProgress && !isAdmin) {
          return { record: null, blockedMidGame: true };
        }
        return { record: room.exportHistoryRecord('ACTIVE') };
      }
    }
    // Otherwise load from persisted 60-day HistoryStore
    return { record: this.historyStore.get(id) };
  }

  handleMessage(ws: WebSocket, msg: ClientMessage): void {
    const session = this.sessions.get(ws);
    if (!session) return;

    try {
      if (msg.type === 'PING') {
        this.send(ws, { type: 'PONG' });
        return;
      }

      if (msg.type === 'CREATE_ROOM') {
        const { room, hostId, hostToken } = this.createRoomInternal(msg.playerName, msg.config);
        this.bindSession(ws, session, room.roomId, hostId, hostToken);
        this.broadcastRoom(room);
        return;
      }

      if (msg.type === 'JOIN_ROOM') {
        const roomId = msg.roomId.trim().toUpperCase();
        const room = this.rooms.get(roomId);
        if (!room) throw new Error(`房间 ${roomId} 不存在`);
        const player = room.addPlayer(msg.playerName, false);
        this.bindSession(ws, session, roomId, player.id, player.token);
        this.broadcastRoom(room);
        return;
      }

      if (msg.type === 'RECONNECT') {
        const roomId = msg.roomId.trim().toUpperCase();
        const room = this.rooms.get(roomId);
        if (!room) throw new Error(`房间 ${roomId} 已失效`);
        const player = room.findPlayerByToken(msg.playerToken);
        if (!player) throw new Error('无效的重连凭证');
        this.bindSession(ws, session, roomId, player.id, player.token);
        room.setConnection(player.id, true);
        return;
      }

      if (!session.roomId || !session.playerId) {
        throw new Error('请先创建或加入房间');
      }
      const room = this.rooms.get(session.roomId);
      if (!room) throw new Error('房间不存在');

      const pid = session.playerId;
      switch (msg.type) {
        case 'SYNC':
          this.send(ws, { type: 'SNAPSHOT', snapshot: room.projectForPlayer(pid) });
          break;
        case 'LEAVE_ROOM':
          this.leaveRoom(room, pid);
          break;
        case 'UPDATE_CONFIG':
          room.updateConfig(pid, msg.config);
          break;
        case 'TOGGLE_READY':
          room.toggleReady(pid);
          break;
        case 'ADD_BOT':
          room.addBot(pid);
          break;
        case 'REMOVE_BOT':
          room.removeBot(pid, msg.botId);
          break;
        case 'KICK_PLAYER': {
          const kicked = room.kickPlayer(pid, msg.targetPlayerId);
          if (!kicked.isBot) {
            const kickedWs = this.playerSockets.get(kicked.id);
            if (kickedWs) {
              this.send(kickedWs, {
                type: 'ERROR',
                code: 'KICKED',
                message: '你已被房主移出房间',
              });
              const kickedSession = this.sessions.get(kickedWs);
              if (kickedSession) {
                kickedSession.roomId = null;
                kickedSession.playerId = null;
              }
              this.playerSockets.delete(kicked.id);
            }
          }
          break;
        }
        case 'START_GAME':
          room.startGame(pid);
          break;
        case 'END_GAME':
          room.endGame(pid);
          break;
        case 'NEXT_ROUND':
          room.nextRound(pid);
          break;
        case 'PLAY_CARDS':
          room.handlePlayCards(pid, msg.cardIds);
          break;
        case 'PASS':
          room.handlePass(pid);
          break;
        case 'INTERCEPT':
          room.handleIntercept(pid, msg.playSeq, msg.cardIds);
          break;
        case 'SKIP_INTERCEPT':
          room.handleSkipIntercept(pid, msg.playSeq);
          break;
        case 'EXTEND_INTERCEPT':
          room.handleExtendIntercept(pid, msg.playSeq);
          break;
        case 'TOGGLE_AUTOPLAY':
          room.toggleAutoPlay(pid);
          break;
        case 'TRIBUTE_GIVE':
          room.handleTributeGive(pid, msg.cardId);
          break;
        case 'TRIBUTE_PICK':
          room.handleTributePick(pid, msg.cardId);
          break;
        case 'TRIBUTE_RETURN':
          room.handleTributeReturn(pid, msg.cardId);
          break;
        case 'TRIBUTE_RETURN_PICK':
          room.handleTributeReturnPick(pid, msg.cardId);
          break;
        case 'NEGOTIATE_STANCE':
          room.handleNegotiateStance(pid, msg.stance);
          break;
        case 'NEGOTIATE_RECOMMEND':
          room.handleNegotiateRecommend(pid, msg.targetPlayerId);
          break;
        case 'NEGOTIATE_CHAT':
          room.handleNegotiateChat(pid, msg.text);
          break;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '操作失败';
      this.send(ws, { type: 'ERROR', code: 'ACTION_ERROR', message });
    }
  }

  private leaveRoom(room: GameRoom, playerId: string): void {
    room.leaveRoom(playerId);

    // Detach every socket of this player (e.g. a second tab) so room updates cannot pull them back in
    this.playerSockets.delete(playerId);
    for (const session of this.sessions.values()) {
      if (session.playerId !== playerId) continue;
      session.roomId = null;
      session.playerId = null;
      this.send(session.ws, { type: 'LEFT_ROOM' });
    }

    // Finished games were already saved when the room returned to the lobby
    if (room.players.every((p) => p.isBot)) {
      room.destroy();
      this.rooms.delete(room.roomId);
    }
  }

  private bindSession(
    ws: WebSocket,
    session: SocketSession,
    roomId: string,
    playerId: string,
    playerToken: string
  ): void {
    session.roomId = roomId;
    session.playerId = playerId;
    this.playerSockets.set(playerId, ws);
    this.send(ws, { type: 'WELCOME', roomId, playerId, playerToken });
  }

  private broadcastRoom(room: GameRoom): void {
    for (const p of room.players) {
      if (p.isBot) continue;
      const ws = this.playerSockets.get(p.id);
      if (ws && ws.readyState === WebSocket.OPEN) {
        const snapshot = room.projectForPlayer(p.id);
        this.send(ws, { type: 'SNAPSHOT', snapshot });
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private generateRoomId(): string {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (let attempt = 0; attempt < 20; attempt++) {
      let id = '';
      for (let i = 0; i < 6; i++) {
        id += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!this.rooms.has(id)) return id;
    }
    return String(Date.now()).slice(-6);
  }
}
