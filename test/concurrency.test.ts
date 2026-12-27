import { describe, expect, it, vi } from "vitest";
import { runWithConcurrency } from "../src/lib/concurrency";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function measureConcurrency(items: readonly number[], limit: number) {
  let inFlight = 0;
  let maxInFlight = 0;
  const seen: number[] = [];
  const gates = new Map<number, ReturnType<typeof deferred>>();

  const run = runWithConcurrency(items, limit, async (item) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    seen.push(item);
    const gate = deferred();
    gates.set(item, gate);
    await gate.promise;
    inFlight--;
  });

  // Release workers wave-by-wave so concurrent slots stay occupied while remaining items exist.
  while (seen.length < items.length || gates.size > 0) {
    await Promise.resolve();
    const ready = [...gates.entries()];
    if (ready.length === 0) break;
    for (const [key, gate] of ready) {
      gates.delete(key);
      gate.resolve();
    }
    await Promise.resolve();
  }

  await run;
  return { maxInFlight, seen };
}

describe("runWithConcurrency", () => {
  it("returns immediately without invoking worker for empty input", async () => {
    const worker = vi.fn(async () => {});
    await runWithConcurrency([], 4, worker);
    expect(worker).not.toHaveBeenCalled();
  });

  it("bounds concurrent executions to the requested limit and processes all items", async () => {
    const items = [1, 2, 3, 4, 5, 6];
    const { maxInFlight, seen } = await measureConcurrency(items, 2);
    expect(maxInFlight).toBe(2);
    expect(seen).toEqual(items);
  });

  it("caps worker count at items.length when limit exceeds item count", async () => {
    const items = [1, 2, 3];
    const { maxInFlight, seen } = await measureConcurrency(items, 10);
    expect(maxInFlight).toBe(3);
    expect(seen).toEqual(items);
  });

  it("propagates errors thrown by worker", async () => {
    await expect(
      runWithConcurrency([1, 2, 3], 2, async (item) => {
        if (item === 2) throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });

  it.each([
    { label: "zero", limit: 0, expected: 1 },
    { label: "negative", limit: -3, expected: 1 },
    { label: "fractional below 1", limit: 0.7, expected: 1 },
    { label: "fractional above 1", limit: 2.9, expected: 2 },
    { label: "NaN", limit: Number.NaN, expected: 1 },
  ])("clamps $label limit ($limit) to concurrency $expected", async ({ limit, expected }) => {
    const items = [1, 2, 3, 4, 5];
    const { maxInFlight, seen } = await measureConcurrency(items, limit);
    expect(maxInFlight).toBe(expected);
    expect(seen).toEqual(items);
  });
});
