import { Card, sortHand } from '@poker33568/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameRoom } from '../src/gameRoom';

function card(id: string, suit: Card['suit'], rank: Card['rank']): Card {
  return { id, deck: 0, suit, rank };
}

afterEach(() => {
  vi.useRealTimers();
});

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

  it('auto-passes in 4s when human player cannot beat lastPlay and keeps normal timeout when able to beat', () => {
    vi.useFakeTimers();
    const room = new GameRoom('TEST04', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 30,
    });
    const p1 = room.addPlayer('Alice');
    const p2 = room.addPlayer('Bob');
    const p3 = room.addPlayer('Carol');
    p2.ready = true;
    p3.ready = true;
    room.startGame(p1.id);

    // Arrange deterministic hands and turn order: Alice -> Bob -> Carol
    room.currentTurnPlayerId = p1.id;
    room.lastPlay = null;
    p1.hand = [card('bj', 'J', 17), card('h3', 'H', 3), card('d6', 'D', 6)];
    p2.hand = [card('s5', 'S', 5), card('c7', 'C', 7)]; // cannot beat Big Joker
    p3.hand = [card('h9', 'H', 9), card('s10', 'S', 10)];

    // Alice plays Big Joker -> Bob cannot beat it
    const beforePlay = Date.now();
    room.handlePlayCards(p1.id, ['bj']);
    expect(room.currentTurnPlayerId).toBe(p2.id);

    const bobSnap = room.projectForPlayer(p2.id);
    const aliceSnap = room.projectForPlayer(p1.id);
    expect(bobSnap.autoPassActive).toBe(true);
    expect(aliceSnap.autoPassActive).toBe(false);
    expect(bobSnap.deadlineAt).not.toBeNull();
    expect(bobSnap.deadlineAt! - beforePlay).toBe(4000);

    // After 3.9s Bob still has the turn; at 4s Bob auto-passes
    vi.advanceTimersByTime(3900);
    expect(room.currentTurnPlayerId).toBe(p2.id);

    vi.advanceTimersByTime(100);
    expect(room.currentTurnPlayerId).toBe(p3.id);
    expect(room.passedPlayerIds.has(p2.id)).toBe(true);
    expect(room.announcements.some((a) => a.includes('Bob 无牌可出，自动不出'))).toBe(true);
    expect(room.projectForPlayer(p2.id).autoPassActive).toBe(false);

    // Now test a human player who CAN beat lastPlay -> normal 30s timeout, autoPassActive = false
    // Carol also cannot beat Big Joker, so let Carol auto-pass to give Alice a fresh lead
    vi.advanceTimersByTime(4000);
    expect(room.currentTurnPlayerId).toBe(p1.id);
    expect(room.lastPlay).toBeNull();

    const beforeSmallPlay = Date.now();
    room.handlePlayCards(p1.id, ['h3']); // Bob has 5 and 7, both beat 3
    expect(room.currentTurnPlayerId).toBe(p2.id);
    const bobCanBeatSnap = room.projectForPlayer(p2.id);
    expect(bobCanBeatSnap.autoPassActive).toBe(false);
    expect(bobCanBeatSnap.deadlineAt! - beforeSmallPlay).toBe(30000);

    // 4 seconds pass -> Bob is NOT auto-passed because he can beat
    vi.advanceTimersByTime(4000);
    expect(room.currentTurnPlayerId).toBe(p2.id);

    room.destroy();
  });

  it('reveals sorted remainingCards ONLY during ROUND_END and MATCH_END, never during PLAYING', () => {
    // 1. ROUND_END check (high soloTargetScore so round 1 ends in ROUND_END)
    const room = new GameRoom('TEST05', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 0,
      soloTargetScore: 99,
    });
    const p1 = room.addPlayer('P1');
    const p2 = room.addPlayer('P2');
    p2.ready = true;
    room.startGame(p1.id);

    // During PLAYING, remainingCards must be strictly undefined for every player
    const playingSnap = room.projectForPlayer(p1.id);
    expect(playingSnap.phase).toBe('PLAYING');
    expect(playingSnap.players.every((p) => p.remainingCards === undefined)).toBe(true);

    // Set deterministic hands so P1 finishes immediately while P2 has unsorted remaining cards
    room.currentTurnPlayerId = p1.id;
    room.lastPlay = null;
    p1.hand = [card('h9', 'H', 9)];
    p2.hand = [card('c3', 'C', 3), card('bj', 'J', 17), card('d14', 'D', 14), card('s8', 'S', 8)];

    room.handlePlayCards(p1.id, ['h9']);
    expect(room.phase).toBe('ROUND_END');

    const roundEndSnap = room.projectForPlayer(p1.id);
    const pubP1 = roundEndSnap.players.find((p) => p.id === p1.id)!;
    const pubP2 = roundEndSnap.players.find((p) => p.id === p2.id)!;
    expect(pubP1.remainingCards).toBeUndefined();
    expect(pubP2.remainingCards).toEqual(sortHand(p2.hand, room.currentHuiRank));
    expect(pubP2.remainingCards?.map((c) => c.id)).toEqual(['bj', 'd14', 's8', 'c3']);
    room.destroy();

    // 2. MATCH_END check (soloTargetScore: 1 so round 1 ends in MATCH_END)
    const matchRoom = new GameRoom('TEST06', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 0,
      soloTargetScore: 1,
    });
    const m1 = matchRoom.addPlayer('M1');
    const m2 = matchRoom.addPlayer('M2');
    m2.ready = true;
    matchRoom.startGame(m1.id);

    matchRoom.currentTurnPlayerId = m1.id;
    matchRoom.lastPlay = null;
    m1.hand = [card('h10', 'H', 10)];
    m2.hand = [card('s4', 'S', 4), card('h15', 'H', 15)];

    matchRoom.handlePlayCards(m1.id, ['h10']);
    expect(matchRoom.phase).toBe('MATCH_END');

    const matchEndSnap = matchRoom.projectForPlayer(m1.id);
    expect(matchEndSnap.players.find((p) => p.id === m1.id)!.remainingCards).toBeUndefined();
    expect(matchEndSnap.players.find((p) => p.id === m2.id)!.remainingCards).toEqual(
      sortHand(m2.hand, matchRoom.currentHuiRank)
    );
    matchRoom.destroy();
  });

  it('defaults botDelayMs to 1000ms and waits dealAnim (2300ms) + 1000ms for first-turn AI leader', () => {
    vi.useFakeTimers();
    const room = new GameRoom('TEST07', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 0,
      turnTimeoutSec: 0,
    });
    const b1 = room.addPlayer('Bot1', true);
    b1.isHost = true;
    room.addPlayer('Bot2', true);

    room.startGame(b1.id);
    const firstLeaderId = room.currentTurnPlayerId!;
    expect(room.lastPlay).toBeNull();

    // First-turn AI leader must wait 2300ms (deal animation) + 1000ms (botDelayMs) = 3300ms
    vi.advanceTimersByTime(3299);
    expect(room.lastPlay).toBeNull();
    expect(room.currentTurnPlayerId).toBe(firstLeaderId);

    vi.advanceTimersByTime(1);
    expect(room.lastPlay).not.toBeNull();
    expect(room.lastPlay!.playerId).toBe(firstLeaderId);

    // Subsequent AI action waits default botDelayMs = 1000ms
    const secondPlayerId = room.currentTurnPlayerId!;
    const prevPlaySeq = room.lastPlay!.playSeq;
    const prevPassedSize = room.passedPlayerIds.size;

    vi.advanceTimersByTime(999);
    expect(room.currentTurnPlayerId).toBe(secondPlayerId);
    expect(room.lastPlay?.playSeq).toBe(prevPlaySeq);
    expect(room.passedPlayerIds.size).toBe(prevPassedSize);

    vi.advanceTimersByTime(1);
    // Second bot either played (new playSeq), passed (new trick/passedPlayerIds), or ended the round
    const acted =
      room.lastPlay === null ||
      room.lastPlay.playSeq !== prevPlaySeq ||
      room.passedPlayerIds.size !== prevPassedSize ||
      room.phase !== 'PLAYING';
    expect(acted).toBe(true);
    room.destroy();

    // Explicit botDelayMs: 0 remains instant (no deal animation wait)
    const fastRoom = new GameRoom(
      'TEST07_FAST',
      () => {},
      {
        mode: 'SOLO',
        deckMode: 'SINGLE',
        interceptWindowSec: 0,
        turnTimeoutSec: 0,
      },
      { botDelayMs: 0 }
    );
    const fb1 = fastRoom.addPlayer('FastBot1', true);
    fb1.isHost = true;
    fastRoom.addPlayer('FastBot2', true);
    fastRoom.startGame(fb1.id);

    vi.advanceTimersByTime(0);
    expect(fastRoom.lastPlay).not.toBeNull();
    fastRoom.destroy();
  });

  it('sets interceptClosed to true when INTERCEPT_WINDOW expires or all skip into TURN_NORMAL', () => {
    vi.useFakeTimers();
    const room = new GameRoom('TEST08', () => {}, {
      mode: 'SOLO',
      deckMode: 'SINGLE',
      interceptWindowSec: 3,
      turnTimeoutSec: 30,
    });
    const p1 = room.addPlayer('Alice');
    const p2 = room.addPlayer('Bob');
    const p3 = room.addPlayer('Carol');
    p2.ready = true;
    p3.ready = true;
    room.startGame(p1.id);

    // Deterministic hands: Alice plays 5, Bob has pair of 5s and pair of 6s
    room.currentTurnPlayerId = p1.id;
    room.lastPlay = null;
    p1.hand = [card('h5', 'H', 5), card('h6', 'H', 6), card('d9', 'D', 9)];
    p2.hand = [card('s5', 'S', 5), card('c5', 'C', 5), card('s6', 'S', 6), card('c6', 'C', 6), card('d10', 'D', 10)];
    p3.hand = [card('h7', 'H', 7), card('h8', 'H', 8)];

    // 1. Timer expiry: INTERCEPT_WINDOW -> TURN_NORMAL must close intercept
    room.handlePlayCards(p1.id, ['h5']);
    expect(room.playSubPhase).toBe('INTERCEPT_WINDOW');
    expect(room.interceptClosed).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(room.playSubPhase).toBe('TURN_NORMAL');
    expect(room.interceptClosed).toBe(true);
    expect(room.currentTurnPlayerId).toBe(p2.id);
    expect(() => room.handleIntercept(p2.id, room.lastPlay!.playSeq, ['s5', 'c5'])).toThrow(
      '该手牌的点/岔机会已关闭'
    );

    // 2. Skip intercept: when all eligible players skip, INTERCEPT_WINDOW -> TURN_NORMAL must close intercept
    room.handlePass(p2.id);
    room.handlePass(p3.id);
    expect(room.currentTurnPlayerId).toBe(p1.id);
    expect(room.lastPlay).toBeNull();

    room.handlePlayCards(p1.id, ['h6']);
    expect(room.playSubPhase).toBe('INTERCEPT_WINDOW');
    expect(room.interceptClosed).toBe(false);

    room.handleSkipIntercept(p2.id, room.lastPlay!.playSeq);
    expect(room.playSubPhase).toBe('TURN_NORMAL');
    expect(room.interceptClosed).toBe(true);
    expect(() => room.handleIntercept(p2.id, room.lastPlay!.playSeq, ['s6', 'c6'])).toThrow(
      '该手牌的点/岔机会已关闭'
    );

    room.destroy();
  });

  /** Alice plays a 5, Bob 岔s it; Carol (human) and Dave (AI) can both 点 */
  function startChain() {
    vi.useFakeTimers();
    const room = new GameRoom('TESTCD', () => {}, {
      mode: 'SOLO',
      deckMode: 'DOUBLE',
      interceptWindowSec: 3,
      turnTimeoutSec: 30,
    });
    const alice = room.addPlayer('Alice');
    const bob = room.addPlayer('Bob');
    const carol = room.addPlayer('Carol');
    const dave = room.addPlayer('Dave', true);
    bob.ready = true;
    carol.ready = true;
    room.startGame(alice.id);

    room.currentTurnPlayerId = alice.id;
    room.lastPlay = null;
    alice.hand = [card('a5', 'H', 5), card('a9', 'D', 9)];
    bob.hand = [card('b5a', 'S', 5), card('b5b', 'C', 5), card('b10', 'D', 10)];
    carol.hand = [card('c5', 'D', 5), card('c7', 'H', 7)];
    dave.hand = [card('d5', 'H', 5), card('d8', 'S', 8)];
    room.handlePlayCards(alice.id, ['a5']);
    room.handleIntercept(bob.id, room.lastPlay!.playSeq, ['b5a', 'b5b']);
    expect(room.playSubPhase).toBe('INTERCEPT_CHAIN');
    return { room, bob, carol, dave };
  }

  it('makes the AI wait out the 1s cooldown before a follow-up 点/岔', () => {
    const { room, bob, dave } = startChain();
    vi.advanceTimersByTime(1999);
    expect(room.lastPlay!.playerId).toBe(bob.id);
    vi.advanceTimersByTime(1);
    expect(room.lastPlay!.playerId).toBe(dave.id);
    expect(room.lastPlay!.interceptKind).toBe('DIAN');
    room.destroy();
  });

  it('lets a player beat the AI to a follow-up 点 once the cooldown is over', () => {
    const { room, carol } = startChain();
    vi.advanceTimersByTime(1500);
    room.handleIntercept(carol.id, room.lastPlay!.playSeq, ['c5']);
    vi.advanceTimersByTime(1000);
    expect(room.lastPlay!.playerId).toBe(carol.id);
    room.destroy();
  });

  it('keeps the full 3s follow-up window after the 1s cooldown', () => {
    const { room, bob, dave } = startChain();
    dave.hand = [card('d8', 'S', 8)];
    vi.advanceTimersByTime(3999);
    expect(room.playSubPhase).toBe('INTERCEPT_CHAIN');
    vi.advanceTimersByTime(1);
    expect(room.playSubPhase).toBe('TURN_NORMAL');
    expect(room.currentTurnPlayerId).toBe(bob.id);
    room.destroy();
  });
});
