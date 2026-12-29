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

  it("links Settings highlights directly to subpages without redirect routes", () => {
    const hrefs = CHANGELOG.flatMap((entry) => entry.highlights.map((h) => h.href).filter(Boolean));
    expect(hrefs).not.toContain("/settings");
    expect(hrefs.some((href) => href?.startsWith("/settings/general"))).toBe(false);

    const dec29 = CHANGELOG.find((entry) => entry.id === "2026-12-29");
    expect(dec29?.highlights[0]?.href).toBe("/settings/bags");

    const dec19 = CHANGELOG.find((entry) => entry.id === "2026-12-19-names-and-sections");
    expect(dec19?.highlights[1]?.href).toBe("/settings/bags#display");
  });
});
