import { ClientMessage, RoomSnapshot, ServerMessage } from '@poker33568/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { HistoryStore } from '../src/historyStore';
import { RoomManager } from '../src/roomManager';

class FakeClient {
  readyState: number = WebSocket.OPEN;
  received: ServerMessage[] = [];

  constructor(private mgr: RoomManager) {
    mgr.registerSocket(this.ws);
  }

  get ws(): WebSocket {
    return this as unknown as WebSocket;
  }

  send(raw: string): void {
    this.received.push(JSON.parse(raw) as ServerMessage);
  }

  say(msg: ClientMessage): void {
    this.mgr.handleMessage(this.ws, msg);
  }

  disconnect(): void {
    this.readyState = WebSocket.CLOSED;
    this.mgr.handleDisconnect(this.ws);
  }

  get last(): ServerMessage {
    return this.received[this.received.length - 1];
  }

  get welcome() {
    const msg = this.received.filter((m) => m.type === 'WELCOME').pop();
    if (msg?.type !== 'WELCOME') throw new Error('no WELCOME received');
    return msg;
  }

  get room(): RoomSnapshot {
    const msg = this.received.filter((m) => m.type === 'SNAPSHOT').pop();
    if (msg?.type !== 'SNAPSHOT') throw new Error('no SNAPSHOT received');
    return msg.snapshot;
  }

  get names(): string[] {
    return this.room.players.map((p) => p.name);
  }
}

describe('Leaving a room from the lobby', () => {
  let dir: string;
  let mgr: RoomManager;
  let host: FakeClient;
  let roomId: string;

  const join = (playerName: string): FakeClient => {
    const client = new FakeClient(mgr);
    client.say({ type: 'JOIN_ROOM', roomId, playerName });
    return client;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker33568-leave-'));
    mgr = new RoomManager({ historyStore: new HistoryStore(dir), enableIdleSweep: false });
    host = new FakeClient(mgr);
    host.say({ type: 'CREATE_ROOM', playerName: 'Host', config: { mode: 'SOLO', turnTimeoutSec: 0 } });
    roomId = host.welcome.roomId;
  });

  afterEach(() => {
    mgr.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('frees the seat of an unready guest so the game can start', () => {
    const guest = join('Guest');
    const other = join('Other');
    other.say({ type: 'TOGGLE_READY' });
    host.say({ type: 'START_GAME' });
    expect(host.last).toMatchObject({ type: 'ERROR', message: '还有玩家未准备' });

    guest.say({ type: 'LEAVE_ROOM' });
    expect(guest.last).toEqual({ type: 'LEFT_ROOM' });
    expect(host.names).toEqual(['Host', 'Other']);
    expect(host.room.players.map((p) => [p.seat, p.team])).toEqual([
      [0, 0],
      [1, 1],
    ]);

    host.say({ type: 'START_GAME' });
    expect(host.room.phase).toBe('PLAYING');
  });

  it('does not pull the player back in, but lets them join again', () => {
    const guest = join('Guest');
    const oldToken = guest.welcome.playerToken;
    guest.say({ type: 'LEAVE_ROOM' });

    host.say({ type: 'UPDATE_CONFIG', config: { enableTribute: false } });
    expect(guest.last).toEqual({ type: 'LEFT_ROOM' });

    guest.say({ type: 'RECONNECT', roomId, playerToken: oldToken });
    expect(guest.last).toMatchObject({ type: 'ERROR', message: '无效的重连凭证' });

    guest.say({ type: 'JOIN_ROOM', roomId, playerName: 'Guest' });
    expect(host.names).toEqual(['Host', 'Guest']);
  });

  it('detaches all tabs of the player who leaves', () => {
    const tab1 = join('Guest');
    const tab2 = new FakeClient(mgr);
    tab2.say({ type: 'RECONNECT', roomId, playerToken: tab1.welcome.playerToken });

    tab1.say({ type: 'LEAVE_ROOM' });
    expect(tab1.last).toEqual({ type: 'LEFT_ROOM' });
    expect(tab2.last).toEqual({ type: 'LEFT_ROOM' });
    tab2.disconnect();
    expect(host.names).toEqual(['Host']);
  });

  it('hands the host role to the next connected human', () => {
    const offline = join('Offline');
    host.say({ type: 'ADD_BOT' });
    const next = join('Next');
    offline.disconnect();

    host.say({ type: 'LEAVE_ROOM' });
    expect(next.room.players.filter((p) => p.isHost).map((p) => p.name)).toEqual(['Next']);
    expect(next.room.players.find((p) => p.name === 'Next')?.ready).toBe(true);

    // The new host really has host rights, and exactly one host remains after the old one rejoins
    next.say({ type: 'UPDATE_CONFIG', config: { enable33568: false } });
    expect(next.room.config.enable33568).toBe(false);
    host.say({ type: 'JOIN_ROOM', roomId, playerName: 'Host' });
    expect(next.room.players.filter((p) => p.isHost)).toHaveLength(1);
  });

  it('closes the room when no human is left', () => {
    host.say({ type: 'ADD_BOT' });
    host.say({ type: 'LEAVE_ROOM' });
    expect(host.last).toEqual({ type: 'LEFT_ROOM' });
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(0);

    host.say({ type: 'CREATE_ROOM', playerName: 'Host' });
    expect(host.names).toEqual(['Host']);
  });

  it('keeps the seat when a player only loses the connection', () => {
    const guest = join('Guest');
    const { playerToken } = guest.welcome;
    guest.disconnect();
    expect(host.room.players.find((p) => p.name === 'Guest')?.connected).toBe(false);

    const back = new FakeClient(mgr);
    back.say({ type: 'RECONNECT', roomId, playerToken });
    expect(back.names).toEqual(['Host', 'Guest']);
  });

  it('refuses to leave during a game', () => {
    const guest = join('Guest');
    guest.say({ type: 'TOGGLE_READY' });
    host.say({ type: 'START_GAME' });

    guest.say({ type: 'LEAVE_ROOM' });
    expect(guest.last).toMatchObject({ type: 'ERROR', message: '对局进行中，无法退出房间' });
    expect(host.names).toEqual(['Host', 'Guest']);
  });
});
