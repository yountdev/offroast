import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIGHT_HEX, TONE_HEX } from "../src/lib/rewind-card";
import { FAMILY_TONE } from "../src/lib/ui";

const css = readFileSync(new URL("../src/styles/global.css", import.meta.url), "utf8");

function lightTone(name: string) {
  const block = css.match(new RegExp(`@utility tone-${name} \\{([^@]*)`))?.[1] ?? "";
  const read = (prop: string) => block.match(new RegExp(`--tone-${prop}: (#[0-9a-f]+);`))?.[1];
  return { fg: read("fg"), bg: read("bg"), bar: read("bar") };
}

describe("Rewind share card palette", () => {
  it("covers every FAMILY_TONE value", () => {
    expect(Object.keys(TONE_HEX).sort()).toEqual([...new Set(Object.values(FAMILY_TONE))].sort());
  });

  it.each(Object.entries(TONE_HEX))("matches the light %s tone in global.css", (tone, hex) => {
    expect(hex).toEqual(lightTone(tone));
  });

  it("matches the light neutral tokens in global.css", () => {
    const theme = css.match(/@theme static \{([^}]*)\}/)?.[1] ?? "";
    for (const [token, hex] of Object.entries(LIGHT_HEX)) {
      expect(theme).toContain(`--color-${token}: ${hex};`);
    }
  });
});
