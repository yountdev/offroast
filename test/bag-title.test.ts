import { describe, expect, it } from "vitest";
import {
  bagFullTitle,
  bagSubtitle,
  bagTablePrimary,
  bagTitle,
  composedBagTitle,
  hasBagIdentity,
  usesExplicitName,
} from "../src/shared/bag-title";
import { bagCreate } from "../src/shared/schemas";

describe("bag-title", () => {
  it("uses explicit name when coffeeNameEnabled is true and name is present", () => {
    const b = {
      name: "Kamwangi AA",
      roaster: { name: "Hydrangea" },
      origin: { name: "Kenya" },
      processing: [{ name: "Washed" }],
      varietals: [{ name: "Landrace" }],
    };
    expect(usesExplicitName(b, true)).toBe(true);
    expect(bagTitle(b, true)).toBe("Kamwangi AA");
    expect(bagSubtitle(b, true)).toBe("Hydrangea / Kenya");
  });

  it("composes Process + Origin + Variety when coffeeNameEnabled is false", () => {
    const b = {
      name: "Kamwangi AA",
      roaster: { name: "Hydrangea" },
      origin: { name: "Kenya" },
      processing: [{ name: "Washed" }],
      varietals: [{ name: "Landrace" }],
    };
    expect(usesExplicitName(b, false)).toBe(false);
    expect(bagTitle(b, false)).toBe("Washed Kenya Landrace");
    expect(bagSubtitle(b, false)).toBe("Hydrangea");
  });

  it("falls back cleanly when explicit name is empty even if coffeeNameEnabled is true", () => {
    const b = {
      name: "",
      roaster: { name: "Sey" },
      origin: { name: "Ethiopia" },
      processing: [{ name: "Natural" }],
      varietals: [{ name: "Pink Bourbon" }],
    };
    expect(usesExplicitName(b, true)).toBe(false);
    expect(bagTitle(b, true)).toBe("Natural Ethiopia Pink Bourbon");
    expect(bagSubtitle(b, true)).toBe("Sey");
  });

  it("appends region when only origin and region are present, without duplicating region in subtitle", () => {
    const b = {
      name: "",
      roaster: { name: "Sey" },
      origin: { name: "Ethiopia" },
      region: "Gedeb",
      processing: [],
      varietals: [],
    };
    expect(composedBagTitle(b)).toBe("Ethiopia, Gedeb");
    expect(bagSubtitle(b, false, { includeRegion: true })).toBe("Sey");
  });

  it("includes region in mobile subtitle when not already part of the composed title", () => {
    const b = {
      name: "",
      roaster: { name: "Hydrangea" },
      origin: { name: "Kenya" },
      region: "Kirinyaga",
      processing: [{ name: "Washed" }],
      varietals: [{ name: "SL28" }],
    };
    expect(bagTitle(b, false)).toBe("Washed Kenya SL28");
    expect(bagSubtitle(b, false, { includeRegion: true })).toBe("Hydrangea / Kirinyaga");
  });

  it("keeps farm or region in subtitle even if it is a substring of process or variety", () => {
    const b = {
      name: "",
      roaster: { name: "Hydrangea" },
      origin: { name: "Colombia" },
      farm: "Ana",
      processing: [{ name: "Anaerobic" }],
      varietals: [{ name: "Landrace" }],
    };
    expect(bagTitle(b, false)).toBe("Anaerobic Colombia Landrace");
    expect(bagSubtitle(b, false, { includeRegion: true })).toBe("Hydrangea / Ana");
  });

  it("handles sparse fallbacks (roaster only, empty)", () => {
    expect(bagTitle({ name: "", roaster: { name: "Airworks" } }, false)).toBe("Airworks");
    expect(bagSubtitle({ name: "", roaster: { name: "Airworks" } }, false)).toBe("");
    expect(bagTitle({ name: "" }, false)).toBe("Untitled bag");
    expect(bagTablePrimary({ name: "", roaster: { name: "Airworks" } })).toEqual({
      text: "Airworks",
      usedRoaster: true,
    });
    expect(bagTablePrimary({ name: "", origin: { name: "Kenya" }, roaster: { name: "Hydrangea" } })).toEqual({
      text: "Kenya",
      usedRoaster: false,
    });
  });

  it("prefaces standalone bag titles with the roaster without duplicating it", () => {
    expect(bagFullTitle({ name: "Finca La Soledad Bourbon", roaster: { name: "Shoebox" } })).toBe(
      "Shoebox Finca La Soledad Bourbon",
    );
    expect(bagFullTitle({ name: "Shoebox Reserve", roaster: { name: "Shoebox" } })).toBe("Shoebox Reserve");
    expect(bagFullTitle({ name: "", roaster: { name: "Airworks" } }, false)).toBe("Airworks");
    expect(bagFullTitle({ name: "Kamwangi AA", roaster: null })).toBe("Kamwangi AA");
  });

  it("validates bagCreate identity when name is omitted", () => {
    expect(hasBagIdentity({ name: "" })).toBe(false);
    expect(hasBagIdentity({ name: "", origin: "Kenya" })).toBe(true);
    expect(bagCreate.safeParse({ name: "" }).success).toBe(false);
    expect(bagCreate.safeParse({ name: "", origin: "Kenya" }).success).toBe(true);
    expect(bagCreate.safeParse({ name: "", processing: ["Washed"], varietals: ["Landrace"] }).success).toBe(true);
  });
});
