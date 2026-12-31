import { Failure, Input, Plan, simulate, SimOptions } from './simulate';

export interface Shrunk {
  plan: Plan;
  inputs: Input[];
  failure: Failure;
  runs: number;
}

/**
 * Finds a short list of actions that still breaks the same rule (delta debugging, "ddmin").
 * It removes ever smaller pieces and keeps each removal that still fails.
 */
export function shrink(plan: Plan, all: Input[], failure: Failure, options: SimOptions = {}, maxRuns = 600): Shrunk {
  let runs = 0;
  let best: Shrunk = { plan, inputs: all, failure, runs };
  const attempt = (nextPlan: Plan, inputs: Input[]): boolean => {
    if (runs >= maxRuns) return false;
    runs += 1;
    const result = simulate(nextPlan, { ...options, replay: inputs });
    if (result.failure?.rule !== failure.rule) return false;
    best = { plan: nextPlan, inputs, failure: result.failure, runs };
    return true;
  };
  if (!attempt(plan, all)) return { ...best, runs };

  // First cut the tail: stop the troubled part as early as possible
  for (const share of [0.05, 0.1, 0.25, 0.5, 0.75]) {
    const troubleMs = Math.ceil(plan.troubleMs * share);
    if (attempt({ ...plan, troubleMs }, all.filter((i) => i.at < troubleMs))) break;
  }

  let size = Math.ceil(best.inputs.length / 2);
  while (size >= 1 && runs < maxRuns) {
    let removed = false;
    for (let i = 0; i < best.inputs.length; ) {
      const rest = [...best.inputs.slice(0, i), ...best.inputs.slice(i + size)];
      if (attempt(best.plan, rest)) removed = true;
      else i += size;
    }
    if (size === 1 && !removed) break;
    size = size === 1 ? 1 : Math.ceil(size / 2);
  }
  return { ...best, runs };
}

export function describeInputs(inputs: Input[]): string[] {
  return inputs.map((i) => {
    const what = i.action.do === 'send' ? JSON.stringify(i.action.msg) : i.action.do;
    return `${(i.at / 1000).toFixed(2).padStart(8)} s  phone ${i.phone}  ${what}`;
  });
}
