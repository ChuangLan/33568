import { describe, expect, it } from 'vitest';
import { GameRoom } from '../src/gameRoom';

describe('GameRoom state machine', () => {
  it('enforces 4 or 6 players for TEAM mode and deals 54 cards in 4-player single deck', () => {
    const room = new GameRoom('TEST01', () => {}, { mode: 'TEAM', deckMode: 'SINGLE', interceptWindowSec: 0 });
    const host = room.addPlayer('Host');
    room.addBot(host.id);
    room.addBot(host.id);
    expect(() => room.startGame(host.id)).toThrow('组队模式仅限 4 人或 6 人');

    room.addBot(host.id);
    room.startGame(host.id);

    expect(room.phase).toBe('PLAYING');
    const totalCards = room.players.reduce((sum, p) => sum + p.hand.length, 0);
    expect(totalCards).toBe(54);
    expect(room.teamProgress?.currentHuiRank).toBe(3);

    // Round 1 lead must belong to the player dealt Heart 3 (♥3)
    const leader = room.players.find((p) => p.id === room.currentTurnPlayerId)!;
    expect(leader.hand.some((c) => c.suit === 'H' && c.rank === 3)).toBe(true);

    // View isolation: host only sees own hand, others see handCount
    const snap = room.projectForPlayer(host.id);
    expect(snap.myHand.length).toBe(host.hand.length);
    expect(snap.players.every((p) => p.handCount >= 13 && p.handCount <= 14)).toBe(true);
    room.destroy();
  });

  it('opens intercept window for non-joker single and closes after next player passes', () => {
    const room = new GameRoom('TEST02', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 0,
    });
    const p1 = room.addPlayer('P1');
    const p2 = room.addPlayer('P2');
    const p3 = room.addPlayer('P3');
    p2.ready = true;
    p3.ready = true;
    room.startGame(p1.id);

    const leaderId = room.currentTurnPlayerId!;
    const leader = room.players.find((p) => p.id === leaderId)!;
    // Play a card
    const cardToPlay = leader.hand[leader.hand.length - 1];
    room.handlePlayCards(leaderId, [cardToPlay.id]);
    expect(room.lastPlay?.playerId).toBe(leaderId);

    const nextId = room.currentTurnPlayerId!;
    room.handlePass(nextId);
    expect(room.interceptClosed).toBe(true);

    // Host can end the game and return to LOBBY; non-host cannot
    expect(() => room.endGame(p2.id)).toThrow('只有房主可以结束游戏');
    room.endGame(p1.id);
    expect(room.phase).toBe('LOBBY');
    expect(room.players.every((p) => p.hand.length === 0)).toBe(true);
    room.destroy();
  });

  it('allows host to kick any human or bot player both in lobby and mid-game', () => {
    const room = new GameRoom('TEST03', () => {}, { mode: 'SOLO', deckMode: 'SINGLE' });
    const host = room.addPlayer('Host');
    const guest1 = room.addPlayer('Guest1');
    const guest2 = room.addPlayer('Guest2');
    const bot = room.addBot(host.id);

    // Non-host cannot kick; host cannot kick self
    expect(() => room.kickPlayer(guest1.id, guest2.id)).toThrow('只有房主可以踢人');
    expect(() => room.kickPlayer(host.id, host.id)).toThrow('房主不能踢出自己');

    // Kick human in lobby
    room.kickPlayer(host.id, guest1.id);
    expect(room.players.map((p) => p.id)).toEqual([host.id, guest2.id, bot.id]);
    expect(room.players.map((p) => p.seat)).toEqual([0, 1, 2]);

    // Start game, then kick human mid-game -> returns remaining players cleanly to LOBBY
    guest2.ready = true;
    room.startGame(host.id);
    expect(room.phase).toBe('PLAYING');

    room.kickPlayer(host.id, guest2.id);
    expect(room.phase).toBe('LOBBY');
    expect(room.players.map((p) => p.id)).toEqual([host.id, bot.id]);
    expect(room.players.every((p) => p.hand.length === 0)).toBe(true);
    room.destroy();
  });
});
