import { ServerMessage } from '@poker33568/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MATCH_RESULT_GRACE_MS } from '../src/gameRoom';
import { HistoryStore } from '../src/historyStore';
import { RoomManager, UPDATE_LOCK_MS } from '../src/roomManager';

function connect(mgr: RoomManager) {
  const received: ServerMessage[] = [];
  const ws = {
    readyState: WebSocket.OPEN,
    send: (raw: string) => received.push(JSON.parse(raw) as ServerMessage),
  } as unknown as WebSocket;
  mgr.registerSocket(ws);
  return { ws, received };
}

describe('Switching to a new server version', () => {
  let dir: string;
  let mgr: RoomManager;

  beforeEach(() => {
    vi.useFakeTimers();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker33568-update-'));
    mgr = new RoomManager({ historyStore: new HistoryStore(dir), enableIdleSweep: false });
  });

  afterEach(() => {
    mgr.destroy();
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const startGame = () => {
    const { room, hostId } = mgr.createRoomInternal('Host', { mode: 'SOLO', turnTimeoutSec: 0 });
    room.addBot(hostId);
    room.startGame(hostId);
    return { room, hostId };
  };

  it('changes nothing while a game is running, not even for waiting rooms', () => {
    const { room } = startGame();
    const waiting = connect(mgr);
    mgr.handleMessage(waiting.ws, { type: 'CREATE_ROOM', playerName: 'Waiting' });
    const before = waiting.received.length;

    expect(mgr.prepareForUpdate()).toEqual({ ready: false, activeGames: 1 });
    expect(room.phase).toBe('PLAYING');
    expect(waiting.received).toHaveLength(before);
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(2);
    expect(() => mgr.createRoomInternal('Other')).not.toThrow();
  });

  it('waits between rounds, and for a minute after the match', () => {
    const { room } = startGame();
    room.phase = 'ROUND_END';
    expect(mgr.prepareForUpdate().ready).toBe(false);

    room.phase = 'MATCH_END';
    room.touchActivity();
    expect(mgr.prepareForUpdate().ready).toBe(false);
    vi.advanceTimersByTime(MATCH_RESULT_GRACE_MS);
    expect(mgr.prepareForUpdate().ready).toBe(true);
  });

  it('closes waiting rooms, tells everyone and blocks new rooms once clear', () => {
    const inLobby = connect(mgr);
    const atHome = connect(mgr);
    mgr.handleMessage(inLobby.ws, { type: 'CREATE_ROOM', playerName: 'Host' });

    expect(mgr.prepareForUpdate()).toEqual({ ready: true, activeGames: 0 });
    expect(inLobby.received.slice(-2)).toMatchObject([
      { type: 'ERROR', code: 'ROOM_CLOSED' },
      { type: 'SERVER_UPDATING' },
    ]);
    expect(atHome.received).toEqual([{ type: 'SERVER_UPDATING' }]);
    expect(connect(mgr).received).toEqual([{ type: 'SERVER_UPDATING' }]);

    mgr.handleMessage(inLobby.ws, { type: 'CREATE_ROOM', playerName: 'Host' });
    expect(inLobby.received.at(-1)).toMatchObject({ type: 'ERROR', message: '服务器正在更新，请稍候再创建房间' });
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(0);
  });

  it('opens again by itself if the update never happens', () => {
    mgr.prepareForUpdate();
    expect(() => mgr.createRoomInternal('Host')).toThrow('服务器正在更新');
    vi.advanceTimersByTime(UPDATE_LOCK_MS);
    expect(() => mgr.createRoomInternal('Host')).not.toThrow();
  });
});
