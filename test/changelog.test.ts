import { describe, expect, it } from "vitest";
import { CHANGELOG, LATEST_CHANGELOG_ENTRY } from "../src/data/changelog";

describe("changelog data", () => {
  it("has at least one entry and exposes the newest as LATEST_CHANGELOG_ENTRY", () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    expect(LATEST_CHANGELOG_ENTRY).toBe(CHANGELOG[0]);
  });

  it("uses unique ids, valid ISO dates, and newest-first order", () => {
    const ids = new Set<string>();
    for (let i = 0; i < CHANGELOG.length; i++) {
      const entry = CHANGELOG[i];
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.highlights.length).toBeGreaterThan(0);
      if (i > 0) {
        expect(entry.date <= CHANGELOG[i - 1].date).toBe(true);
      }
    }
  });
});
