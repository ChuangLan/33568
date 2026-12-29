import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatHistoryAsMarkdown, HISTORY_RETENTION_MS, HistoryStore } from '../src/historyStore';
import { RoomManager } from '../src/roomManager';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker33568-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Admin room limits, 1-hour idle auto-close & 60-day history store', () => {
  it('enforces max 5 concurrent rooms and allows admin to close a room to free a slot', () => {
    const store = new HistoryStore(makeTmpDir());
    const mgr = new RoomManager({ maxRooms: 5, historyStore: store, enableIdleSweep: false });

    const createdIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const { room } = mgr.createRoomInternal(`Host${i}`);
      createdIds.push(room.roomId);
    }

    expect(mgr.getAdminRoomsSummary().activeCount).toBe(5);
    expect(() => mgr.createRoomInternal('Host6')).toThrow('最大同时房间数上限（5 桌）');

    // Admin closes room 1 -> slot freed!
    expect(mgr.closeRoom(createdIds[0], 'ADMIN')).toBe(true);
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(4);

    const { room: sixth } = mgr.createRoomInternal('Host6');
    expect(sixth.roomId).toBeTruthy();
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(5);

    mgr.destroy();
  });

  it('auto-closes rooms idle for >= 1 hour and persists their play history', () => {
    const store = new HistoryStore(makeTmpDir());
    const oneHourMs = 60 * 60 * 1000;
    const mgr = new RoomManager({
      maxRooms: 5,
      idleTimeoutMs: oneHourMs,
      historyStore: store,
      enableIdleSweep: false,
    });

    const { room, hostId } = mgr.createRoomInternal('HostA', {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 0,
    });
    room.addBot(hostId);
    room.startGame(hostId);

    // Play one move so history has events
    const leaderId = room.currentTurnPlayerId!;
    const leader = room.players.find((p) => p.id === leaderId)!;
    room.handlePlayCards(leaderId, [leader.hand[0].id]);

    // Anti-card-counting: mid-round snapshot hides history and non-admin API is blocked
    expect(room.projectForPlayer(hostId).recentHistory).toEqual([]);
    expect(mgr.getHistoryById(room.historyRecordId, false).blockedMidGame).toBe(true);
    expect(mgr.getHistoryById(room.historyRecordId, true).record).not.toBeNull();

    // Simulate 1 hour + 1 second idle
    const futureNow = room.lastActivityAt + oneHourMs + 1000;
    const closed = mgr.sweepIdleRooms(futureNow);
    expect(closed).toEqual([room.roomId]);
    expect(mgr.getAdminRoomsSummary().activeCount).toBe(0);

    // History persisted on disk and retrievable by recordId!
    const saved = store.get(room.historyRecordId);
    expect(saved).not.toBeNull();
    expect(saved!.closeReason).toBe('IDLE_TIMEOUT');
    expect(saved!.events.some((e) => e.kind === 'PLAY')).toBe(true);

    const md = formatHistoryAsMarkdown(saved!);
    expect(md).toContain(room.roomId);
    expect(md).toContain('出牌');

    mgr.destroy();
  });

  it('retains history for 60 days and prunes records older than 60 days', () => {
    const store = new HistoryStore(makeTmpDir());
    const now = Date.now();
    const oldTs = now - HISTORY_RETENTION_MS - 10_000;
    const recentTs = now - 10 * 24 * 60 * 60 * 1000; // 10 days ago

    store.save({
      recordId: 'OLD_ROOM',
      roomId: 'OLD001',
      createdAt: oldTs,
      updatedAt: oldTs,
      closedAt: oldTs,
      closeReason: 'IDLE_TIMEOUT',
      config: {
        mode: 'TEAM',
        deckMode: 'SINGLE',
        enable33568: true,
        enableTribute: true,
        turnTimeoutSec: 30,
        negotiateTimeoutSec: 15,
        interceptWindowSec: 3,
        enableExtend: true,
        extendLimitPerRound: 2,
        extendSec: 10,
      },
      players: [],
      events: [{ seq: 1, timestamp: oldTs, roundNumber: 1, kind: 'ROUND_START', detail: 'start' }],
    });

    store.save({
      recordId: 'RECENT_ROOM',
      roomId: 'NEW001',
      createdAt: recentTs,
      updatedAt: recentTs,
      closedAt: recentTs,
      closeReason: 'ADMIN',
      config: {
        mode: 'TEAM',
        deckMode: 'SINGLE',
        enable33568: true,
        enableTribute: true,
        turnTimeoutSec: 30,
        negotiateTimeoutSec: 15,
        interceptWindowSec: 3,
        enableExtend: true,
        extendLimitPerRound: 2,
        extendSec: 10,
      },
      players: [],
      events: [{ seq: 1, timestamp: recentTs, roundNumber: 1, kind: 'ROUND_START', detail: 'start' }],
    });

    expect(store.pruneExpired(now)).toBe(1);
    expect(store.get('OLD_ROOM')).toBeNull();
    expect(store.get('RECENT_ROOM')).not.toBeNull();
  });
});
