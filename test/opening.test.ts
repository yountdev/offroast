import { describe, expect, it } from "vitest";
import type { Bag } from "../src/lib/db/bags";
import { daySpread, summarizeOpening } from "../src/lib/opening";

function bag(id: number, overrides: Partial<Bag> = {}): Bag {
  return {
    id,
    name: `Coffee ${id}`,
    state: "empty",
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    ...overrides,
  } as Bag;
}

describe("opening stats", () => {
  it("computes average and median, and hides below the minimum", () => {
    expect(daySpread([])).toBeNull();
    expect(daySpread([10])).toBeNull();
    expect(daySpread([10, 20, 60])).toEqual({ count: 3, average: 30, median: 20 });
    expect(daySpread([10, 21])).toEqual({ count: 2, average: 16, median: 16 });
  });

  it("summarizes rest at opening, days to finish and the fastest finish", () => {
    const s = summarizeOpening([
      bag(1, { opened_on: "2026-02-01", emptied_on: "2026-02-20", rest_at_open: 7, days_open: 19 }),
      bag(2, { opened_on: "2026-03-01", emptied_on: "2026-03-10", rest_at_open: 21, days_open: 9 }),
      bag(3, { opened_on: "2026-04-01", emptied_on: "2026-04-30", rest_at_open: 14, days_open: 29 }),
      bag(4, { state: "open", opened_on: "2026-05-01", rest_at_open: 10, days_open: 5 }),
      bag(5, { state: "open", opened_on: "2026-04-20", days_open: 16 }),
      bag(6),
    ]);
    expect(s.rest).toEqual({ count: 4, average: 13, median: 12 });
    expect(s.finish).toEqual({ count: 3, average: 19, median: 19 });
    expect(s.fastest?.id).toBe(2);
  });

  it("returns nothing for bags without dates", () => {
    const s = summarizeOpening([bag(1), bag(2)]);
    expect(s).toEqual({ rest: null, finish: null, fastest: null });
  });

  it("leaves out bags opened and emptied on the same day", () => {
    const s = summarizeOpening([
      bag(1, { opened_on: "2026-02-01", emptied_on: "2026-02-01", days_open: 0 }),
      bag(2, { opened_on: "2026-03-01", emptied_on: "2026-03-10", days_open: 9 }),
      bag(3, { opened_on: "2026-04-01", emptied_on: "2026-04-15", days_open: 14 }),
    ]);
    expect(s.finish).toEqual({ count: 2, average: 12, median: 12 });
    expect(s.fastest?.id).toBe(2);
  });

  it("ignores a single finished bag", () => {
    const s = summarizeOpening([bag(1, { opened_on: "2026-02-01", emptied_on: "2026-02-20", days_open: 19 })]);
    expect(s.finish).toBeNull();
    expect(s.fastest).toBeNull();
  });
});
