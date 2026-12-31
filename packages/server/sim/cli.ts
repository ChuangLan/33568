import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { KNOWN_ISSUES } from './knownIssues';
import { RULES } from './rules';
import { describeInputs, shrink } from './shrink';
import { Failure, makePlan, simulate } from './simulate';

const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '1000' },
    seed: { type: 'string', default: '1' },
    jobs: { type: 'string', default: String(Math.max(1, Math.min(16, os.availableParallelism() - 4))) },
    profile: { type: 'string', default: 'mixed' },
    strict: { type: 'boolean', default: false },
    json: { type: 'string' },
    help: { type: 'boolean', default: false },
  },
});

type Profile = 'mixed' | 'all' | 'none';
interface Found {
  seed: number;
  failure: Failure;
}
interface Totals {
  games: number;
  virtualMs: number;
  steps: number;
  intercepts: number;
  tributes: number;
  kinds: string[];
  known: Record<string, number[]>;
  found: Found[];
}

const profile = values.profile as Profile;
const known = values.strict ? [] : KNOWN_ISSUES;

function runRange(first: number, step: number, end: number): Totals {
  const t: Totals = { games: 0, virtualMs: 0, steps: 0, intercepts: 0, tributes: 0, kinds: [], known: {}, found: [] };
  const kinds = new Set<string>();
  for (let seed = first; seed < end; seed += step) {
    const r = simulate(makePlan(seed, profile), { known });
    t.games += 1;
    t.virtualMs += r.stats.virtualMs;
    t.steps += r.stats.steps;
    t.intercepts += r.stats.intercepts;
    t.tributes += r.stats.tributes;
    r.stats.kinds.forEach((k) => kinds.add(k));
    for (const k of r.known) (t.known[k] ??= []).push(seed);
    if (r.failure) t.found.push({ seed, failure: r.failure });
  }
  t.kinds = [...kinds];
  return t;
}

function merge(parts: Totals[]): Totals {
  const all = parts[0];
  for (const p of parts.slice(1)) {
    for (const key of ['games', 'virtualMs', 'steps', 'intercepts', 'tributes'] as const) all[key] += p[key];
    all.kinds = [...new Set([...all.kinds, ...p.kinds])];
    for (const [k, seeds] of Object.entries(p.known)) all.known[k] = [...(all.known[k] ?? []), ...seeds];
    all.found.push(...p.found);
  }
  all.found.sort((a, b) => a.seed - b.seed);
  Object.values(all.known).forEach((seeds) => seeds.sort((a, b) => a - b));
  return all;
}

async function main(): Promise<void> {
  if (values.help) {
    console.log(
      'npm run sim -- [--games 1000] [--seed 1] [--jobs N] [--profile mixed|all|none] [--strict] [--json file]\n' +
        'Repeat one game: --seed <seed> --games 1. --strict also stops at the known issues.'
    );
    return;
  }
  const first = Number(values.seed);
  const end = first + Number(values.games);
  const jobs = Math.min(Number(values.jobs), end - first);
  const started = Date.now();
  const parts =
    jobs <= 1
      ? [runRange(first, 1, end)]
      : await Promise.all(
          Array.from({ length: jobs }, (_, i) =>
            new Promise<Totals>((resolve, reject) => {
              const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
                env: { ...process.env, SIM_RANGE: `${first + i},${jobs},${end}` },
              });
              child.once('message', (m) => resolve(m as Totals));
              child.once('error', reject);
              child.once('exit', (code) => code && reject(new Error(`worker stopped with code ${code}`)));
            })
          )
        );
  const total = merge(parts);
  const seconds = (Date.now() - started) / 1000;

  console.log(
    `${total.games} games, ${(total.virtualMs / 3_600_000).toFixed(1)} hours of play in ${seconds.toFixed(1)} s ` +
      `(${jobs} processes), ${total.steps} steps, ${total.intercepts} 点/岔, ${total.tributes} 上贡`
  );
  for (const issue of KNOWN_ISSUES) {
    const seeds = total.known[issue.rule];
    if (seeds) console.log(`known   ${issue.rule}: ${seeds.length} games, first seed ${seeds[0]}. ${issue.note}`);
  }

  const reports = [];
  const rules = [...new Set(total.found.map((f) => f.failure.rule))];
  for (const rule of rules) {
    const games = total.found.filter((f) => f.failure.rule === rule);
    // Shrink the few shortest cases and show the best one
    const best = [...games]
      .sort((a, b) => a.failure.atMs - b.failure.atMs)
      .slice(0, 3)
      .map(({ seed }) => {
        const plan = makePlan(seed, profile);
        const run = simulate(plan, { known });
        return { seed, before: run.inputs.length, ...shrink(plan, run.inputs, run.failure!, { known }) };
      })
      .sort((a, b) => a.inputs.length - b.inputs.length)[0];
    reports.push({ rule, games: games.length, ...best });
    console.log(`\nFAILED  ${rule}: ${games.length} games. Rule: ${RULES[rule]}`);
    console.log(`        ${best.failure.detail}`);
    console.log(`        seed ${best.seed}, ${best.before} actions reduced to ${best.inputs.length} in ${best.runs} runs:`);
    for (const line of describeInputs(best.inputs)) console.log(`        ${line}`);
  }
  if (rules.length === 0) console.log('No new failures.');
  if (values.json) fs.writeFileSync(values.json, JSON.stringify({ total, seconds, reports }, null, 2));
  process.exitCode = rules.length > 0 ? 1 : 0;
}

if (process.env.SIM_RANGE && process.send) {
  const [first, step, end] = process.env.SIM_RANGE.split(',').map(Number);
  process.send(runRange(first, step, end), () => process.disconnect());
} else {
  await main();
}
