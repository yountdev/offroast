import { describe, expect, it } from "vitest";
import { daysBetween, isIsoDate, todayIn } from "../src/shared/dates";
import { daysFrozen, daysRested, restDays, type RestInput } from "../src/shared/rest";

const bag = (overrides: Partial<RestInput> = {}): RestInput => ({
  state: "sealed",
  roast_date: "2026-11-01",
  freezes: [],
  ...overrides,
});

describe("daysBetween", () => {
  it("counts calendar days", () => {
    expect(daysBetween("2026-11-01", "2026-11-01")).toBe(0);
    expect(daysBetween("2026-11-01", "2026-12-10")).toBe(39);
  });

  it("ignores daylight saving changes", () => {
    expect(daysBetween("2026-11-01", "2026-11-02")).toBe(1);
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
  });
});

describe("rest math", () => {
  const today = "2026-12-10";

  it("never frozen", () => {
    expect(restDays(bag(), today)).toEqual({ days_frozen: 0, days_rested: 39 });
  });

  it("frozen now counts up to today", () => {
    const b = bag({ state: "frozen", freezes: [{ started_on: "2026-11-05", ended_on: null }] });
    expect(restDays(b, today)).toEqual({ days_frozen: 35, days_rested: 4 });
  });

  it("thawed stops counting frozen days", () => {
    const b = bag({ state: "open", freezes: [{ started_on: "2026-11-05", ended_on: "2026-11-25" }] });
    expect(restDays(b, today)).toEqual({ days_frozen: 20, days_rested: 19 });
  });

  it("refrozen sums every freeze", () => {
    const b = bag({
      state: "frozen",
      freezes: [
        { started_on: "2026-11-05", ended_on: "2026-11-15" },
        { started_on: "2026-12-01", ended_on: null },
      ],
    });
    expect(restDays(b, today)).toEqual({ days_frozen: 19, days_rested: 20 });
  });

  it("empty bags have no rest days", () => {
    const b = bag({ state: "empty", freezes: [{ started_on: "2026-11-05", ended_on: "2026-11-15" }] });
    expect(restDays(b, today)).toEqual({ days_frozen: 10, days_rested: null });
  });

  it("missing roast date has no rest days", () => {
    expect(daysRested(bag({ roast_date: null }), today)).toBeNull();
    expect(daysFrozen([], today)).toBe(0);
  });

  it("a freeze that starts and ends the same day adds nothing", () => {
    const b = bag({ freezes: [{ started_on: "2026-12-10", ended_on: "2026-12-10" }] });
    expect(daysRested(b, today)).toBe(39);
  });
});

describe("todayIn", () => {
  it("keeps the New York date after 7 pm when UTC is already tomorrow", () => {
    const at = new Date("2026-12-11T00:30:00Z");
    expect(todayIn("America/New_York", at)).toBe("2026-12-10");
    expect(todayIn("UTC", at)).toBe("2026-12-11");
  });

  it("rolls over at local midnight", () => {
    expect(todayIn("America/New_York", new Date("2026-12-11T05:00:00Z"))).toBe("2026-12-11");
  });

  it("rest days use the local date, not UTC", () => {
    const today = todayIn("America/New_York", new Date("2026-12-11T00:30:00Z"));
    expect(daysRested(bag(), today)).toBe(39);
  });
});

describe("isIsoDate", () => {
  it("accepts real dates only", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("12/10/2026")).toBe(false);
  });
});
