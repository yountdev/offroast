import { vi } from "vitest";

export interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

export function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Holds callers on deferred gates until `targetInFlight` callers are simultaneously in flight,
 * then releases all held gates and lets subsequent callers proceed immediately.
 */
export function createConcurrencyBarrier(targetInFlight: number) {
  let inFlight = 0;
  let released = targetInFlight <= 1;
  const gates: Deferred[] = [];

  const releaseAll = () => {
    released = true;
    while (gates.length) gates.shift()!.resolve();
  };

  return {
    /** Records an entry that stays in flight without waiting on the barrier (e.g. a stalled request). */
    enter() {
      inFlight++;
      if (!released && inFlight >= targetInFlight) releaseAll();
    },
    leave() {
      inFlight--;
    },
    async wait() {
      inFlight++;
      try {
        if (!released) {
          if (inFlight >= targetInFlight) {
            releaseAll();
          } else {
            const gate = deferred();
            gates.push(gate);
            await gate.promise;
          }
        }
      } finally {
        inFlight--;
      }
    },
    /** Holds the caller until `targetInFlight` entries are active, keeping `inFlight` incremented while `fn` runs. */
    async hold<T>(fn: () => Promise<T>): Promise<T> {
      inFlight++;
      try {
        if (!released) {
          if (inFlight >= targetInFlight) {
            releaseAll();
          } else {
            const gate = deferred();
            gates.push(gate);
            await gate.promise;
          }
        }
        return await fn();
      } finally {
        inFlight--;
      }
    },
  };
}

export interface FakeDateClock {
  set: (time: Date | number | string) => void;
  advance: (ms: number) => void;
}

/**
 * Freezes only `Date` (safe with Miniflare D1/R2) for the duration of `fn` and restores real timers in `finally`.
 */
export async function withFakeDate<T>(
  now: Date | number | string,
  fn: (clock: FakeDateClock) => Promise<T> | T,
): Promise<T> {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try {
    return await fn({
      set: (time) => vi.setSystemTime(time),
      advance: (ms) => vi.setSystemTime(Date.now() + ms),
    });
  } finally {
    vi.useRealTimers();
  }
}

/**
 * Enables Vitest fake timers for the duration of `fn` and restores real timers in `finally`.
 */
export async function withFakeTimers<T>(
  fn: () => Promise<T> | T,
  options?: Parameters<typeof vi.useFakeTimers>[0],
): Promise<T> {
  vi.useFakeTimers(options);
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

/**
 * Yields multiple microtask turns without scheduling real timers.
 */
export async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

/**
 * Sets `changed_at` on existing rows in synced SQLite tables to a past ISO timestamp so
 * subsequent mutations are strictly newer than a `changesSince` cursor without sleeping.
 * Sync update triggers fire only `WHEN NEW.changed_at IS OLD.changed_at`.
 */
export async function backdateSyncRows(
  db: D1Database,
  tables: readonly string[],
  iso = "2026-01-01T00:00:00.000Z",
): Promise<void> {
  await db.batch(tables.map((table) => db.prepare(`UPDATE ${table} SET changed_at = ?`).bind(iso)));
}
