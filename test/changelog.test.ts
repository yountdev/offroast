import { describe, expect, it } from "vitest";
import { CHANGELOG, opensSignedOut, LATEST_CHANGELOG_ENTRY } from "../src/data/changelog";

describe("changelog data", () => {
  it("knows which links need an account", () => {
    for (const href of ["/help", "/help/freezing", "/demo", "/demo#/add", "/signup"])
      expect(opensSignedOut(href), href).toBe(true);
    for (const href of ["/", "/add", "/stats", "/settings/account#deleted", "/helpful"])
      expect(opensSignedOut(href), href).toBe(false);
  });

  it("has at least one entry and exposes the newest as LATEST_CHANGELOG_ENTRY", () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    expect(LATEST_CHANGELOG_ENTRY).toBe(CHANGELOG[0]);
  });

  it("uses unique ids, valid ISO dates, and newest-first order", () => {
    const ids = new Set<string>();
    const dates = new Set<string>();
    for (let i = 0; i < CHANGELOG.length; i++) {
      const entry = CHANGELOG[i];
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      expect(dates.has(entry.date), `duplicate changelog date ${entry.date}: merge into one entry`).toBe(false);
      dates.add(entry.date);
      expect(entry.highlights.length).toBeLessThanOrEqual(3);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.highlights.length).toBeGreaterThan(0);
      if (i > 0) {
        expect(entry.date <= CHANGELOG[i - 1].date).toBe(true);
      }
    }
  });
});
