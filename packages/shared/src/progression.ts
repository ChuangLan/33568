import { LevelRank, TeamId, TeamProgressState } from './types';

export function getSoloPointsTable(playerCount: number): number[] {
  if (playerCount <= 2) return [4, 1];
  const points: number[] = [];
  points.push(playerCount + 3); // 1st
  points.push(playerCount); // 2nd
  for (let rank = 3; rank <= playerCount; rank++) {
    points.push(playerCount - rank + 1); // 3rd = N-2 ... last = 1
  }
  return points;
}

export function getDefaultSoloTargetScore(playerCount: number): number {
  return getSoloPointsTable(playerCount)[0] * 3;
}

export function createInitialTeamProgress(): TeamProgressState {
  return {
    levels: [3, 3],
    currentHuiTeam: 0,
    currentHuiRank: 3,
    gouHuiLaiTeam: null,
  };
}

/**
 * Advances a team's level according to v1.4 rules:
 * - Sequence: 3 -> 5 -> 6 -> 7 -> 8 -> 9 -> 10 -> J(11) -> K(13) -> A(14)
 * - 4 and Q are never played
 * - Gate levels 3, J(11), A(14) require catching ALL opponents (caughtCount === teamSize)
 * - Passing 3 or J always jumps +2 (3->5, J->K) regardless of 4p or 6p
 * - Cannot skip J or A
 */
export function advanceTeamLevel(
  current: LevelRank,
  caughtCount: number,
  teamSize: number
): { nextLevel: LevelRank; wonMatch: boolean; delta: number } {
  if (caughtCount <= 0) {
    return { nextLevel: current, wonMatch: false, delta: 0 };
  }

  const allCaught = caughtCount >= teamSize;

  if (current === 3) {
    if (allCaught) {
      return { nextLevel: 5, wonMatch: false, delta: 2 };
    }
    return { nextLevel: 3, wonMatch: false, delta: 0 };
  }

  if (current === 11) {
    if (allCaught) {
      return { nextLevel: 13, wonMatch: false, delta: 2 };
    }
    return { nextLevel: 11, wonMatch: false, delta: 0 };
  }

  if (current === 14) {
    if (allCaught) {
      return { nextLevel: 14, wonMatch: true, delta: 1 };
    }
    return { nextLevel: 14, wonMatch: false, delta: 0 };
  }

  if (current === 13) {
    // K -> A (cannot skip A)
    return { nextLevel: 14, wonMatch: false, delta: 1 };
  }

  // Levels 5..10: advance by caughtCount, capped at J (11)
  const target = Math.min(current + caughtCount, 11) as LevelRank;
  return { nextLevel: target, wonMatch: false, delta: target - current };
}

export interface TeamRoundResolution {
  nextProgress: TeamProgressState;
  wonMatch: boolean;
  matchWinnerTeam?: TeamId;
  levelDelta: number;
  gouHuiLaiTriggered: boolean;
  gouHuiLaiSucceeded: boolean;
}

export function resolveTeamRoundProgression(
  prev: TeamProgressState,
  firstFinisherTeam: TeamId,
  caughtCount: number,
  teamSize: number
): TeamRoundResolution {
  const nextLevels: [LevelRank, LevelRank] = [prev.levels[0], prev.levels[1]];
  const allCaught = caughtCount >= teamSize;

  // Case 1: Current round is a "勾回来" chance round
  if (prev.gouHuiLaiTeam !== null) {
    const hookTeam = prev.gouHuiLaiTeam;
    if (firstFinisherTeam === hookTeam && allCaught) {
      // 成功勾回来！Directly back to J
      nextLevels[hookTeam] = 11;
      return {
        nextProgress: {
          levels: nextLevels,
          currentHuiTeam: hookTeam,
          currentHuiRank: 11,
          gouHuiLaiTeam: null,
        },
        wonMatch: false,
        levelDelta: 8,
        gouHuiLaiTriggered: false,
        gouHuiLaiSucceeded: true,
      };
    }

    // Did not hook back; lose the one-round chance and resolve normally
    const adv = advanceTeamLevel(nextLevels[firstFinisherTeam], caughtCount, teamSize);
    nextLevels[firstFinisherTeam] = adv.nextLevel;
    return {
      nextProgress: {
        levels: nextLevels,
        currentHuiTeam: firstFinisherTeam,
        currentHuiRank: nextLevels[firstFinisherTeam],
        gouHuiLaiTeam: null,
      },
      wonMatch: adv.wonMatch,
      matchWinnerTeam: adv.wonMatch ? firstFinisherTeam : undefined,
      levelDelta: adv.delta,
      gouHuiLaiTriggered: false,
      gouHuiLaiSucceeded: false,
    };
  }

  // Case 2: Playing a team's J 会儿 and the opponent catches ALL of them -> fall back to 3!
  if (prev.currentHuiRank === 11 && firstFinisherTeam !== prev.currentHuiTeam && allCaught) {
    const fallenTeam = prev.currentHuiTeam;
    nextLevels[fallenTeam] = 3;

    const adv = advanceTeamLevel(nextLevels[firstFinisherTeam], caughtCount, teamSize);
    nextLevels[firstFinisherTeam] = adv.nextLevel;

    if (adv.wonMatch) {
      return {
        nextProgress: {
          levels: nextLevels,
          currentHuiTeam: firstFinisherTeam,
          currentHuiRank: nextLevels[firstFinisherTeam],
          gouHuiLaiTeam: null,
        },
        wonMatch: true,
        matchWinnerTeam: firstFinisherTeam,
        levelDelta: adv.delta,
        gouHuiLaiTriggered: true,
        gouHuiLaiSucceeded: false,
      };
    }

    // Next round is fallenTeam's free-tribute "勾回来" round playing 3
    return {
      nextProgress: {
        levels: nextLevels,
        currentHuiTeam: fallenTeam,
        currentHuiRank: 3,
        gouHuiLaiTeam: fallenTeam,
      },
      wonMatch: false,
      levelDelta: adv.delta,
      gouHuiLaiTriggered: true,
      gouHuiLaiSucceeded: false,
    };
  }

  // Case 3: Standard round
  const adv = advanceTeamLevel(nextLevels[firstFinisherTeam], caughtCount, teamSize);
  nextLevels[firstFinisherTeam] = adv.nextLevel;

  return {
    nextProgress: {
      levels: nextLevels,
      currentHuiTeam: firstFinisherTeam,
      currentHuiRank: nextLevels[firstFinisherTeam],
      gouHuiLaiTeam: null,
    },
    wonMatch: adv.wonMatch,
    matchWinnerTeam: adv.wonMatch ? firstFinisherTeam : undefined,
    levelDelta: adv.delta,
    gouHuiLaiTriggered: false,
    gouHuiLaiSucceeded: false,
  };
}
