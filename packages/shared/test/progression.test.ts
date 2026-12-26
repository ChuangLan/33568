import { describe, expect, it } from 'vitest';
import {
  advanceTeamLevel,
  createInitialTeamProgress,
  getDefaultSoloTargetScore,
  getSoloPointsTable,
  resolveTeamRoundProgression,
} from '../src/progression';

describe('Solo scoring', () => {
  it('matches the documented solo points table for 2..6 players', () => {
    expect(getSoloPointsTable(2)).toEqual([4, 1]);
    expect(getSoloPointsTable(3)).toEqual([6, 3, 1]);
    expect(getSoloPointsTable(4)).toEqual([7, 4, 2, 1]);
    expect(getSoloPointsTable(5)).toEqual([8, 5, 3, 2, 1]);
    expect(getSoloPointsTable(6)).toEqual([9, 6, 4, 3, 2, 1]);
    expect(getDefaultSoloTargetScore(4)).toBe(21);
  });
});

describe('Team level progression (会儿 & 勾回来)', () => {
  it('requires catching all at 3, J, A and jumps +2 at 3 and J (4 and Q never played)', () => {
    // At 3: catching 1 in 4p does NOT upgrade
    expect(advanceTeamLevel(3, 1, 2).nextLevel).toBe(3);
    // At 3: catching all (2 in 4p, 3 in 6p) jumps fixed +2 to 5
    expect(advanceTeamLevel(3, 2, 2).nextLevel).toBe(5);
    expect(advanceTeamLevel(3, 3, 3).nextLevel).toBe(5);

    // Cannot skip J
    expect(advanceTeamLevel(10, 2, 2).nextLevel).toBe(11);
    expect(advanceTeamLevel(9, 3, 3).nextLevel).toBe(11);

    // At J: catching 1 does NOT upgrade; catching all jumps fixed +2 to K (13)
    expect(advanceTeamLevel(11, 1, 2).nextLevel).toBe(11);
    expect(advanceTeamLevel(11, 2, 2).nextLevel).toBe(13);
    expect(advanceTeamLevel(11, 3, 3).nextLevel).toBe(13);

    // Cannot skip A from K
    expect(advanceTeamLevel(13, 2, 2)).toEqual({ nextLevel: 14, wonMatch: false, delta: 1 });

    // At A: catching 1 does not win; catching all wins match
    expect(advanceTeamLevel(14, 1, 2).wonMatch).toBe(false);
    expect(advanceTeamLevel(14, 2, 2).wonMatch).toBe(true);
  });

  it('triggers J fall-back to 3 and one-round "勾回来" playing 3', () => {
    const start = {
      levels: [11, 7] as [11, 7],
      currentHuiTeam: 0 as const,
      currentHuiRank: 11 as const,
      gouHuiLaiTeam: null,
    };

    // Team 1 catches all of Team 0 while playing Team 0's J
    const fell = resolveTeamRoundProgression(start, 1, 2, 2);
    expect(fell.gouHuiLaiTriggered).toBe(true);
    expect(fell.nextProgress.levels).toEqual([3, 9]);
    expect(fell.nextProgress.gouHuiLaiTeam).toBe(0);
    expect(fell.nextProgress.currentHuiTeam).toBe(0);
    expect(fell.nextProgress.currentHuiRank).toBe(3);

    // Next round: Team 0 catches all -> 成功勾回来! Back to J!
    const hooked = resolveTeamRoundProgression(fell.nextProgress, 0, 2, 2);
    expect(hooked.gouHuiLaiSucceeded).toBe(true);
    expect(hooked.nextProgress.levels).toEqual([11, 9]);
    expect(hooked.nextProgress.currentHuiTeam).toBe(0);
    expect(hooked.nextProgress.currentHuiRank).toBe(11);
    expect(hooked.nextProgress.gouHuiLaiTeam).toBeNull();

    // Alternative: Team 0 only catches 1 -> loses 勾回来 chance, stays at 3
    const missed = resolveTeamRoundProgression(fell.nextProgress, 0, 1, 2);
    expect(missed.gouHuiLaiSucceeded).toBe(false);
    expect(missed.nextProgress.levels).toEqual([3, 9]);
    expect(missed.nextProgress.gouHuiLaiTeam).toBeNull();
  });

  it('starts at level 3 for both teams', () => {
    const init = createInitialTeamProgress();
    expect(init.levels).toEqual([3, 3]);
    expect(init.currentHuiRank).toBe(3);
  });
});
