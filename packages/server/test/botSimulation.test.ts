import { findPlayableIntercepts, LevelRank } from '@poker33568/shared';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '../src/gameRoom';

const VALID_LEVELS = new Set<LevelRank>([3, 5, 6, 7, 8, 9, 10, 11, 13, 14]);

describe('4-Bot Full Match Simulation', () => {
  it('completes a full 4-bot TEAM match from Level 3 all the way past A without deadlocks', () => {
    const room = new GameRoom(
      'BOT4T1',
      () => {},
      {
        mode: 'TEAM',
        deckMode: 'SINGLE',
        enable33568: true,
        enableTribute: true,
        interceptWindowSec: 0,
        turnTimeoutSec: 0,
        negotiateTimeoutSec: 15,
      },
      { botDelayMs: 999999 }
    );

    const b1 = room.addPlayer('机器人1号', true);
    b1.isHost = true;
    room.addPlayer('机器人2号', true);
    room.addPlayer('机器人3号', true);
    room.addPlayer('机器人4号', true);

    room.startGame(b1.id);

    let totalSteps = 0;
    let roundsPlayed = 0;
    let tributeRounds = 0;
    let negotiateRounds = 0;
    let interceptCount = 0;
    const roundLogs: string[] = [];

    const MAX_ROUNDS = 120;
    const MAX_STEPS_PER_ROUND = 400;

    while ((room.phase as string) !== 'MATCH_END' && roundsPlayed < MAX_ROUNDS) {
      let roundSteps = 0;
      let sawTribute = false;
      let sawNegotiate = false;

      // Verify exact 54 cards at start of each round
      const dealtCards = room.players.reduce((s, p) => s + p.hand.length, 0);
      expect(dealtCards).toBe(54);
      expect(VALID_LEVELS.has(room.teamProgress!.currentHuiRank)).toBe(true);
      expect(room.teamProgress!.currentHuiRank).not.toBe(4);
      expect(room.teamProgress!.currentHuiRank).not.toBe(12);

      while ((room.phase as string) !== 'ROUND_END' && (room.phase as string) !== 'MATCH_END') {
        if (room.phase === 'TRIBUTE_GIVE') sawTribute = true;
        if (room.phase === 'NEGOTIATE_LEAD') sawNegotiate = true;

        // Occasionally let a bot trigger a valid 点/岔 if available
        let intercepted = false;
        if (room.phase === 'PLAYING' && room.lastPlay && !room.interceptClosed) {
          for (const p of room.players) {
            if (p.id !== room.lastPlay.playerId && p.hand.length > 0) {
              const options = findPlayableIntercepts(
                p.hand,
                room.lastPlay.combo,
                room.playSubPhase === 'INTERCEPT_CHAIN'
              );
              if (options.length > 0) {
                room.handleIntercept(p.id, room.lastPlay.playSeq, options[0].map((c) => c.id));
                interceptCount += 1;
                intercepted = true;
                break;
              }
            }
          }
        }

        if (!intercepted) {
          room.stepBotNow();
        }

        roundSteps += 1;
        totalSteps += 1;
        expect(roundSteps).toBeLessThan(MAX_STEPS_PER_ROUND);
      }

      roundsPlayed += 1;
      if (sawTribute) tributeRounds += 1;
      if (sawNegotiate) negotiateRounds += 1;

      const summary = room.lastRoundSummary!;
      expect(summary).toBeTruthy();
      roundLogs.push(
        `R${summary.roundNumber}: ${summary.headline} | 奇:${room.teamProgress!.levels[0]} 偶:${room.teamProgress!.levels[1]}`
      );

      // Verify levels never land on 4 or Q (12)
      expect(VALID_LEVELS.has(room.teamProgress!.levels[0])).toBe(true);
      expect(VALID_LEVELS.has(room.teamProgress!.levels[1])).toBe(true);

      if (room.phase === 'ROUND_END') {
        room.nextRound(b1.id);
      }
    }

    expect(room.phase).toBe('MATCH_END');
    expect(room.lastRoundSummary?.matchWinnerTeam).toBeDefined();
    expect(roundsPlayed).toBeGreaterThanOrEqual(4);
    expect(tributeRounds).toBeGreaterThan(0);

    console.log(
      `[4-Bot TEAM Simulation] Finished in ${roundsPlayed} rounds, ${totalSteps} actions, ${tributeRounds} tribute rounds, ${negotiateRounds} negotiate rounds, ${interceptCount} intercepts.`
    );
    console.log(roundLogs.slice(0, 10).join('\n'));
    if (roundLogs.length > 10) {
      console.log(`... (${roundLogs.length - 10} more rounds) ...`);
      console.log(roundLogs.slice(-3).join('\n'));
    }

    room.destroy();
  });

  it('completes a multi-round 4-bot SOLO match to target score without deadlocks', () => {
    const room = new GameRoom(
      'BOT4S1',
      () => {},
      {
        mode: 'SOLO',
        deckMode: 'SINGLE',
        enable33568: true,
        enableTribute: true,
        interceptWindowSec: 0,
        turnTimeoutSec: 0,
      },
      { botDelayMs: 999999 }
    );

    const b1 = room.addPlayer('单人AI-1', true);
    b1.isHost = true;
    room.addPlayer('单人AI-2', true);
    room.addPlayer('单人AI-3', true);
    room.addPlayer('单人AI-4', true);

    room.startGame(b1.id);

    let rounds = 0;
    while ((room.phase as string) !== 'MATCH_END' && rounds < 40) {
      let steps = 0;
      while ((room.phase as string) !== 'ROUND_END' && (room.phase as string) !== 'MATCH_END') {
        room.stepBotNow();
        steps += 1;
        expect(steps).toBeLessThan(400);
      }
      rounds += 1;
      if (room.phase === 'ROUND_END') {
        room.nextRound(b1.id);
      }
    }

    expect(room.phase).toBe('MATCH_END');
    expect(room.lastRoundSummary?.matchWinnerPlayerId).toBeDefined();
    console.log(
      `[4-Bot SOLO Simulation] Finished in ${rounds} rounds. Winner: ${room.lastRoundSummary?.headline}`
    );
    room.destroy();
  });

  it('exercises live 4-bot intercept (点/岔) windows and thinking extension without deadlocks', { timeout: 30_000 }, async () => {
    const room = new GameRoom(
      'BOT4INT',
      () => {},
      {
        mode: 'TEAM',
        deckMode: 'SINGLE',
        enable33568: true,
        enableTribute: false,
        interceptWindowSec: 0.05,
        extendSec: 0.08,
        enableExtend: true,
        turnTimeoutSec: 0,
      },
      { botDelayMs: 10, interceptCooldownMs: 0 }
    );

    const b1 = room.addPlayer('点岔AI-1', true);
    b1.isHost = true;
    room.addPlayer('点岔AI-2', true);
    room.addPlayer('点岔AI-3', true);
    room.addPlayer('点岔AI-4', true);

    room.startGame(b1.id);

    let intercepts = 0;
    let extensions = 0;

    // Poll at 15ms intervals to trigger intercepts & an extension during live windows
    const startMs = Date.now();
    while (room.phase !== 'ROUND_END' && room.phase !== 'MATCH_END') {
      if (Date.now() - startMs > 8000) {
        throw new Error('4-bot live intercept round timed out');
      }

      if (room.phase === 'PLAYING' && room.lastPlay && !room.interceptClosed) {
        for (const p of room.players) {
          if (p.id !== room.lastPlay.playerId && p.hand.length > 0) {
            const opts = findPlayableIntercepts(
              p.hand,
              room.lastPlay.combo,
              room.playSubPhase === 'INTERCEPT_CHAIN'
            );
            if (opts.length > 0) {
              if (extensions === 0 && p.extendRemaining > 0) {
                room.handleExtendIntercept(p.id, room.lastPlay.playSeq);
                extensions += 1;
              }
              room.handleIntercept(p.id, room.lastPlay.playSeq, opts[0].map((c) => c.id));
              intercepts += 1;
              break;
            }
          }
        }
      }

      await new Promise((r) => setTimeout(r, 15));
    }

    expect(room.phase === 'ROUND_END' || room.phase === 'MATCH_END').toBe(true);
    console.log(
      `[4-Bot Live Intercept Simulation] Round finished cleanly with ${intercepts} 点/岔 intercepts and ${extensions} thinking extensions. Result: ${room.lastRoundSummary?.headline}`
    );
    room.destroy();
  });
});
