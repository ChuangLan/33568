import crypto from 'node:crypto';

export type Rng = () => number;

/** Small seeded random number generator (mulberry32). The same seed always gives the same numbers. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const chance = (rng: Rng, p: number): boolean => rng() < p;
export const between = (rng: Rng, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));
export const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)];

/** Server timers run before player input that arrives in the same millisecond. */
const SERVER = 0;
const INPUT = 1;

interface Task {
  at: number;
  lane: number;
  order: number;
  run: () => void;
  every?: number;
  cancelled?: boolean;
}

/** A clock that jumps straight to the next event, so a 30 s wait takes no real time. */
export class VirtualClock {
  now = 1_800_000_000_000;
  private heap: Task[] = [];
  private order = 0;

  add(delay: number, run: () => void, lane = INPUT, every?: number): Task {
    const task: Task = { at: this.now + Math.max(0, delay), lane, order: this.order++, run, every };
    this.push(task);
    return task;
  }

  /** Runs the next task. Returns false when none is due before `until`. */
  step(until: number): boolean {
    while (this.heap.length > 0) {
      if (this.heap[0].at > until) return false;
      const task = this.pop();
      if (task.cancelled) continue;
      this.now = task.at;
      if (task.every !== undefined) {
        task.at = this.now + task.every;
        task.order = this.order++;
        this.push(task);
      }
      task.run();
      return true;
    }
    return false;
  }

  private before(a: Task, b: Task): boolean {
    if (a.at !== b.at) return a.at < b.at;
    if (a.lane !== b.lane) return a.lane < b.lane;
    return a.order < b.order;
  }

  private push(task: Task): void {
    const h = this.heap;
    let i = h.push(task) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(h[i], h[parent])) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
  }

  private pop(): Task {
    const h = this.heap;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && this.before(h[l], h[m])) m = l;
        if (r < h.length && this.before(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Runs `fn` in a closed world: time, timers, shuffles and ids all come from the clock and the seed.
 * The game code itself is unchanged. `fn` must be synchronous; everything is restored afterwards.
 */
export function inWorld<T>(
  seed: number,
  onServerError: (args: unknown[]) => void,
  fn: (clock: VirtualClock) => T
): T {
  const clock = new VirtualClock();
  const dealRng = createRng(seed ^ 0x5eed);
  let ids = 0;
  const nextId = () => (++ids).toString(16).padStart(8, '0');

  const cryptoApi = crypto as unknown as Record<string, unknown>;
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    now: Date.now,
    random: Math.random,
    randomUUID: cryptoApi.randomUUID,
    randomBytes: cryptoApi.randomBytes,
    error: console.error,
  };
  const timer = (every: boolean) => (run: () => void, ms = 0) => {
    const task = clock.add(ms, run, SERVER, every ? ms : undefined);
    return Object.assign(task, { unref: () => task, ref: () => task });
  };
  const cancel = (task?: Task | null) => {
    if (task) task.cancelled = true;
  };

  Object.assign(globalThis, {
    setTimeout: timer(false),
    clearTimeout: cancel,
    setInterval: timer(true),
    clearInterval: cancel,
  });
  Date.now = () => clock.now;
  Math.random = dealRng;
  cryptoApi.randomUUID = () => `id-${nextId()}`;
  cryptoApi.randomBytes = () => ({ toString: () => nextId() });
  console.error = (...args: unknown[]) => onServerError(args);

  try {
    return fn(clock);
  } finally {
    Object.assign(globalThis, {
      setTimeout: real.setTimeout,
      clearTimeout: real.clearTimeout,
      setInterval: real.setInterval,
      clearInterval: real.clearInterval,
    });
    Date.now = real.now;
    Math.random = real.random;
    cryptoApi.randomUUID = real.randomUUID;
    cryptoApi.randomBytes = real.randomBytes;
    console.error = real.error;
  }
}
