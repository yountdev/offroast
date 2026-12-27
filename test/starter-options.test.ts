import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pickerLists } from "../src/components/bags/types";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { listOptions } from "../src/lib/db/options";
import { bagCreate } from "../src/shared/schemas";
import { spellingKey, STARTER_OPTIONS, withStarters } from "../src/shared/starter-options";
import { localD1 } from "./helpers/d1";

describe("starter options", () => {
  it.each(Object.entries(STARTER_OPTIONS))("has no repeats in %s", (_, names) => {
    expect(new Set(names.map(spellingKey)).size).toBe(names.length);
  });

  it.each([
    ["SL28", "SL-28"],
    ["sl 34", "SL-34"],
    ["Geisha", "Gesha"],
    ["Catuaí", "Catuai"],
    ["Co-fermented", "Coferment"],
    ["Wet Hulled", "Wet-hulled"],
  ])("treats %s as %s", (a, b) => expect(spellingKey(a)).toBe(spellingKey(b)));

  it("keeps the person's spelling and hides ours", () => {
    expect(withStarters([{ name: "geisha" }], ["Bourbon", "Gesha"])).toEqual([
      { name: "geisha" },
      { name: "Bourbon", suggested: true },
    ]);
  });

  it("keeps different varieties apart", () => {
    expect(withStarters([{ name: "Orange Bourbon" }], ["Bourbon", "Pink Bourbon"])).toHaveLength(3);
  });
});

describe("a blank account", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;
  beforeAll(async () => {
    d1 = await localD1();
  }, 60_000);
  afterAll(() => d1?.dispose());
  beforeEach(() => d1.reset());

  it("sees suggestions while its saved lists stay empty", async () => {
    const saved = await listOptions(d1.db, OWNER_ID);
    expect([saved.origins, saved.tags]).toEqual([[], []]);
    const lists = pickerLists(saved);
    expect(lists.origins.map((o) => o.name)).toEqual(STARTER_OPTIONS.origins);
    expect(lists.processing.map((o) => o.name)).toEqual(STARTER_OPTIONS.processing);
    expect(lists.varietals.map((o) => o.name)).toEqual(STARTER_OPTIONS.varietals);
    expect([lists.roasters, lists.tasting_notes]).toEqual([[], []]);
  });

  it("saves a used suggestion once", async () => {
    for (const name of ["One", "Two"]) {
      const { today: _today, ...bag } = bagCreate.parse({
        name,
        origin: "Kenya",
        processing: ["Washed"],
        varietals: ["SL-28"],
      });
      await createBag(d1.db, OWNER_ID, bag, "2026-12-10");
    }
    const saved = await listOptions(d1.db, OWNER_ID);
    expect(saved.origins.map((o) => [o.name, o.bags])).toEqual([["Kenya", 2]]);
    expect(saved.tags.map((t) => [t.name, t.bags])).toEqual([
      ["Washed", 2],
      ["SL-28", 2],
    ]);
    const lists = pickerLists(saved);
    expect(lists.origins[0]).toEqual({ name: "Kenya" });
    expect(lists.origins).toHaveLength(20);
  });
});
