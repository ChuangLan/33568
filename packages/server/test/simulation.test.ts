import { describe, expect, it } from 'vitest';
import { KNOWN_ISSUES } from '../sim/knownIssues';
import { describeInputs, shrink } from '../sim/shrink';
import { makePlan, simulate } from '../sim/simulate';

const GAMES = 150;

describe('game simulator', () => {
  it('plays the same game again for the same seed', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const first = simulate(makePlan(seed), { known: KNOWN_ISSUES });
      const second = simulate(makePlan(seed), { known: KNOWN_ISSUES });
      expect(second.fingerprint).toBe(first.fingerprint);
      expect(second.inputs).toEqual(first.inputs);
    }
  });

  it('plays the same game again from the recorded actions', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const plan = makePlan(seed);
      const first = simulate(plan, { known: KNOWN_ISSUES });
      const replay = simulate(plan, { known: KNOWN_ISSUES, replay: first.inputs });
      expect(replay.fingerprint).toBe(first.fingerprint);
    }
  });

  it('restores the real clock and random numbers', () => {
    const { now } = Date;
    const { random } = Math;
    const { setTimeout } = globalThis;
    simulate(makePlan(1), { known: KNOWN_ISSUES });
    expect(Date.now).toBe(now);
    expect(Math.random).toBe(random);
    expect(globalThis.setTimeout).toBe(setTimeout);
  });

  it(`keeps every rule in ${GAMES} simulated games`, { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= GAMES; seed++) {
      const plan = makePlan(seed);
      const result = simulate(plan, { known: KNOWN_ISSUES });
      if (!result.failure) continue;
      const short = shrink(plan, result.inputs, result.failure, { known: KNOWN_ISSUES });
      expect.fail(
        `Seed ${seed} breaks "${short.failure.rule}": ${short.failure.detail}\n` +
          `${describeInputs(short.inputs).join('\n')}\n` +
          `Repeat it: npm run sim -- --seed ${seed} --games 1`
      );
    }
  });
});
