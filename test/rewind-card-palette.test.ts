import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIGHT_HEX, TONE_HEX } from "../src/lib/rewind-card";

const css = readFileSync(new URL("../src/styles/global.css", import.meta.url), "utf8");

function lightTone(name: string) {
  const block = css.match(new RegExp(`@utility tone-${name} \\{([^@]*)`))?.[1] ?? "";
  const read = (prop: string) => block.match(new RegExp(`--tone-${prop}: (#[0-9a-f]+);`))?.[1];
  return { fg: read("fg"), bg: read("bg"), bar: read("bar") };
}

describe("Rewind share card palette", () => {
  it.each(Object.keys(TONE_HEX))("matches the light %s tone in global.css", (tone) => {
    expect(TONE_HEX[tone]).toEqual(lightTone(tone));
  });

  it("matches the light neutral tokens in global.css", () => {
    const theme = css.match(/@theme static \{([^}]*)\}/)?.[1] ?? "";
    for (const [token, hex] of Object.entries(LIGHT_HEX)) {
      expect(theme).toContain(`--color-${token}: ${hex};`);
    }
  });
});
