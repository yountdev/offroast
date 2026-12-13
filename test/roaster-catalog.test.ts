import { expect, it } from "vitest";
import { findRoaster, ROASTER_CATALOG } from "../src/shared/roaster-catalog";

it("matches names regardless of case, apostrophes and common suffixes", () => {
  expect(findRoaster("sey")?.name).toBe("Sey");
  expect(findRoaster("Sey Coffee")?.name).toBe("Sey");
  expect(findRoaster("H&S Coffee Roasters")?.name).toBe("H&S");
  expect(findRoaster(" picky chemist ")?.name).toBe("The Picky Chemist");
  expect(findRoaster("Gout & Co")?.name).toBe("Goût & Co");
  expect(findRoaster("Klover")).toBeNull();
  expect(findRoaster("")).toBeNull();
  expect(findRoaster(null)).toBeNull();
});

it("gives every published rest its wording and source", () => {
  for (const r of ROASTER_CATALOG.filter((r) => r.rest_days != null)) {
    expect(r.stated, r.name).toBeTruthy();
    expect(r.url, r.name).toMatch(/^https:\/\//);
  }
});

it("finds every name and alias as its own roaster", () => {
  for (const r of ROASTER_CATALOG) {
    for (const n of [r.name, ...(r.aliases ?? [])]) expect(findRoaster(n)?.name, n).toBe(r.name);
  }
});
