import { ClientMessage, ServerMessage } from '@poker33568/shared';
import { WebSocket } from 'ws';
import { GameRoom } from './gameRoom';

interface SocketSession {
  ws: WebSocket;
  roomId: string | null;
  playerId: string | null;
}

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private sessions = new Map<WebSocket, SocketSession>();
  private playerSockets = new Map<string, WebSocket>();

  registerSocket(ws: WebSocket): void {
    this.sessions.set(ws, { ws, roomId: null, playerId: null });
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

  handleMessage(ws: WebSocket, msg: ClientMessage): void {
    const session = this.sessions.get(ws);
    if (!session) return;

    try {
      if (msg.type === 'PING') {
        this.send(ws, { type: 'PONG' });
        return;
      }

      if (msg.type === 'CREATE_ROOM') {
        const roomId = this.generateRoomId();
        const room = new GameRoom(roomId, (r) => this.broadcastRoom(r), msg.config);
        this.rooms.set(roomId, room);
        const player = room.addPlayer(msg.playerName, false);
        this.bindSession(ws, session, roomId, player.id, player.token);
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
