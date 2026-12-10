import { describe, expect, it } from "vitest";
import { suggestTagCasing } from "../src/shared/casing";

describe("suggestTagCasing", () => {
  it("suggests Title Case for processes and varieties while preserving codes", () => {
    expect(suggestTagCasing("Red honey", "title")).toBe("Red Honey");
    expect(suggestTagCasing("typica mejorado", "title")).toBe("Typica Mejorado");
    expect(suggestTagCasing("Red Honey", "title")).toBeNull();
    expect(suggestTagCasing("SL-28", "title")).toBeNull();
    expect(suggestTagCasing("H1", "title")).toBeNull();
    expect(suggestTagCasing("Ruiru 11", "title")).toBeNull();
  });

  it("suggests Sentence case for tasting notes", () => {
    expect(suggestTagCasing("Blood Orange", "sentence")).toBe("Blood orange");
    expect(suggestTagCasing("apple juice", "sentence")).toBe("Apple juice");
    expect(suggestTagCasing("Blood orange", "sentence")).toBeNull();
  });
});
