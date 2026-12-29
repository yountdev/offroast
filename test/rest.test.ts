import { describe, expect, it, vi } from "vitest";
import { daysBetween, isIsoDate, localHourIn, resetDateTimeFormatCaches, todayIn } from "../src/shared/dates";
import {
  daysFrozen,
  daysFrozenBetween,
  daysOpen,
  daysRested,
  restAtEmpty,
  restAtOpen,
  restDays,
  type RestInput,
} from "../src/shared/rest";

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

  it("matches uncached ISO dates across time zones and DST boundaries", () => {
    const instants = [
      new Date("2026-03-08T04:59:59Z"), // just before midnight EST on US spring-forward day
      new Date("2026-03-08T05:00:00Z"), // local midnight EST on spring-forward day
      new Date("2026-03-08T07:30:00Z"), // after 2 AM -> 3 AM EDT jump
      new Date("2026-03-09T03:59:59Z"), // 23:59:59 EDT
      new Date("2026-03-09T04:00:00Z"), // midnight EDT
      new Date("2026-11-01T03:59:59Z"), // just before midnight EDT on US fall-back day
      new Date("2026-11-01T04:00:00Z"), // midnight EDT on fall-back day
      new Date("2026-11-01T06:30:00Z"), // after 2 AM -> 1 AM EST repeat
      new Date("2026-11-02T04:59:59Z"), // 23:59:59 EST
      new Date("2026-11-02T05:00:00Z"), // midnight EST
    ];
    const zones = ["America/New_York", "America/Los_Angeles", "UTC", "Asia/Tokyo", "Pacific/Auckland"];
    for (const tz of zones) {
      const reference = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      for (const at of instants) {
        expect(todayIn(tz, at)).toBe(reference.format(at));
      }
    }
  });

  it("throws RangeError for invalid time zones without caching them", () => {
    resetDateTimeFormatCaches();
    expect(() => todayIn("Mars/Olympus_Mons", new Date("2026-12-11T00:00:00Z"))).toThrow(RangeError);
    expect(() => todayIn("Mars/Olympus_Mons", new Date("2026-12-11T00:00:00Z"))).toThrow(RangeError);
    expect(todayIn("UTC", new Date("2026-12-11T00:00:00Z"))).toBe("2026-12-11");
  });

  it("reuses Intl.DateTimeFormat per time zone while tracking advancing dates", () => {
    resetDateTimeFormatCaches();
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      expect(todayIn("America/New_York", new Date("2026-12-10T12:00:00Z"))).toBe("2026-12-10");
      expect(todayIn("America/New_York", new Date("2026-12-11T12:00:00Z"))).toBe("2026-12-11");
      expect(todayIn("Asia/Tokyo", new Date("2026-12-10T16:00:00Z"))).toBe("2026-12-11");
      expect(todayIn("Asia/Tokyo", new Date("2026-12-11T16:00:00Z"))).toBe("2026-12-12");
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("localHourIn", () => {
  it("returns 0-23 local hours across DST boundaries and midnight", () => {
    expect(localHourIn("America/New_York", Date.parse("2026-03-08T05:00:00Z"))).toBe(0);
    expect(localHourIn("America/New_York", Date.parse("2026-03-08T06:59:00Z"))).toBe(1);
    expect(localHourIn("America/New_York", Date.parse("2026-03-08T07:00:00Z"))).toBe(3);
    expect(localHourIn("America/New_York", Date.parse("2026-11-01T05:30:00Z"))).toBe(1);
    expect(localHourIn("America/New_York", Date.parse("2026-11-01T06:30:00Z"))).toBe(1);
    expect(localHourIn("America/New_York", Date.parse("2026-11-01T07:30:00Z"))).toBe(2);
    expect(localHourIn("Asia/Tokyo", Date.parse("2026-12-14T00:00:00Z"))).toBe(9);
  });

  it("throws RangeError for invalid time zones without caching them", () => {
    resetDateTimeFormatCaches();
    expect(() => localHourIn("Mars/Olympus_Mons", Date.parse("2026-12-14T00:00:00Z"))).toThrow(RangeError);
    expect(() => localHourIn("Mars/Olympus_Mons", Date.parse("2026-12-14T00:00:00Z"))).toThrow(RangeError);
  });

  it("reuses Intl.DateTimeFormat per unique time zone", () => {
    resetDateTimeFormatCaches();
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      expect(localHourIn("America/New_York", Date.parse("2026-12-14T14:00:00Z"))).toBe(9);
      expect(localHourIn("America/New_York", Date.parse("2026-12-14T15:00:00Z"))).toBe(10);
      expect(localHourIn("Europe/London", Date.parse("2026-12-14T14:00:00Z"))).toBe(14);
      expect(localHourIn("Europe/London", Date.parse("2026-12-14T15:00:00Z"))).toBe(15);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("isIsoDate", () => {
  it("accepts real dates only", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("12/10/2026")).toBe(false);
  });
});

describe("opened and emptied math", () => {
  const today = "2026-12-10";
  const use = (overrides = {}) => ({
    roast_date: "2026-11-01",
    opened_on: null as string | null,
    emptied_on: null as string | null,
    freezes: [] as { started_on: string; ended_on: string | null }[],
    ...overrides,
  });

  it("counts frozen days only inside the window", () => {
    const freezes = [
      { started_on: "2026-11-05", ended_on: "2026-11-15" },
      { started_on: "2026-12-01", ended_on: null },
    ];
    expect(daysFrozenBetween(freezes, "2026-11-01", "2026-11-10", today)).toBe(5);
    expect(daysFrozenBetween(freezes, "2026-11-20", "2026-11-30", today)).toBe(0);
    expect(daysFrozenBetween(freezes, "2026-11-10", "2026-12-05", today)).toBe(9);
  });

  it("needs a roast date and an opened date for rest at opening", () => {
    expect(restAtOpen(use(), today)).toBeNull();
    expect(restAtOpen(use({ roast_date: null, opened_on: "2026-11-20" }), today)).toBeNull();
    expect(restAtOpen(use({ opened_on: "2026-11-25" }), today)).toBe(24);
  });

  it("leaves out freezes before opening from rest at opening", () => {
    const freezes = [{ started_on: "2026-11-05", ended_on: "2026-11-15" }];
    expect(restAtOpen(use({ opened_on: "2026-11-25", freezes }), today)).toBe(14);
  });

  it("counts days open to emptying, or to today, minus freezes while open", () => {
    expect(daysOpen(use(), today)).toBeNull();
    expect(daysOpen(use({ opened_on: "2026-12-01" }), today)).toBe(9);
    expect(daysOpen(use({ opened_on: "2026-11-20", emptied_on: "2026-11-30" }), today)).toBe(10);
    const freezes = [{ started_on: "2026-11-22", ended_on: "2026-11-25" }];
    expect(daysOpen(use({ opened_on: "2026-11-20", emptied_on: "2026-11-30", freezes }), today)).toBe(7);
  });

  it("counts rest up to the day the bag was emptied", () => {
    expect(restAtEmpty(use(), today)).toBeNull();
    expect(restAtEmpty(use({ roast_date: null, emptied_on: "2026-11-30" }), today)).toBeNull();
    expect(restAtEmpty(use({ emptied_on: "2026-11-30" }), today)).toBe(29);
    const freezes = [{ started_on: "2026-11-05", ended_on: "2026-11-15" }];
    expect(restAtEmpty(use({ emptied_on: "2026-11-30", freezes }), today)).toBe(19);
  });
});
