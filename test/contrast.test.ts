import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles/global.css", import.meta.url), "utf8");
const viewToggle = readFileSync(new URL("../src/components/ViewToggle.svelte", import.meta.url), "utf8");

function relativeLuminance(hex: string): number {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) throw new Error(`Invalid hex color: ${hex}`);
  const [r, g, b] = m.slice(1).map((v) => {
    const c = parseInt(v, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseTokens(block: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const [, name, hex] of block.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi)) {
    tokens[name] = hex.toLowerCase();
  }
  return tokens;
}

const lightBlock = css.match(/@theme static \{([\s\S]*?)\n\}/)?.[1] ?? "";
const darkBlock = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root \{([\s\S]*?)\n\s*\}\s*\n\}/)?.[1] ?? "";
const light = parseTokens(lightBlock);
const dark = parseTokens(darkBlock);

function parseToneBars(name: string): { light: string; dark: string } {
  const block = css.match(new RegExp(`@utility tone-${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
  const [lightPart = "", darkPart = ""] = block.split(/@media \(prefers-color-scheme: dark\)/);
  const lightBar = lightPart.match(/--tone-bar:\s*(#[0-9a-f]{6});/i)?.[1];
  const darkBar = darkPart.match(/--tone-bar:\s*(#[0-9a-f]{6});/i)?.[1];
  if (!lightBar || !darkBar) throw new Error(`Missing --tone-bar for tone-${name}`);
  return { light: lightBar.toLowerCase(), dark: darkBar.toLowerCase() };
}

describe("WCAG 2.2 SC 1.4.11 non-text contrast", () => {
  it("keeps --color-line unchanged for decorative hairlines", () => {
    expect(light.line).toBe("#dedcd7");
    expect(dark.line).toBe("#34312c");
  });

  it("routes interactive control borders to border-field", () => {
    const components = css.match(/@layer components \{([\s\S]*?)\n\}/)?.[1] ?? "";
    for (const selector of [".btn-quiet", ".btn-danger", ".view-switch"]) {
      const rule = components.match(new RegExp(`\\${selector} \\{([\\s\\S]*?)\\n\\s*\\}`))?.[1] ?? "";
      expect(rule, `${selector} should use border-field`).toContain("border-field");
      expect(rule, `${selector} should not use border-line`).not.toContain("border-line");
    }
    expect(viewToggle).toContain("border-field");
    expect(viewToggle).not.toContain("border-line");
  });

  it("uses high-contrast ink/surface styling for pressed ViewToggle buttons", () => {
    expect(viewToggle).toContain("aria-pressed:bg-ink");
    expect(viewToggle).toContain("aria-pressed:text-surface");
    expect(viewToggle).not.toContain("aria-pressed:bg-sunken");
  });

  it("meets >= 3.2:1 contrast for interactive borders and pressed toggles in light and dark modes", () => {
    // --color-field borders against page, surface, and sunken backgrounds
    expect(contrastRatio(light.field, light.surface)).toBeGreaterThanOrEqual(3.2);
    expect(contrastRatio(light.field, light.sunken)).toBeGreaterThanOrEqual(3.2);
    expect(contrastRatio(dark.field, dark.surface)).toBeGreaterThanOrEqual(3.2);
    expect(contrastRatio(dark.field, dark.bg)).toBeGreaterThanOrEqual(3.2);

    // Pressed ViewToggle fill (--color-ink) against surface and icon (--color-surface)
    expect(contrastRatio(light.ink, light.surface)).toBeGreaterThanOrEqual(3.2);
    expect(contrastRatio(dark.ink, dark.surface)).toBeGreaterThanOrEqual(3.2);
  });

  it("meets >= 3.2:1 contrast for rest ruler borders against rest tracks in light and dark modes", () => {
    expect(contrastRatio(light["rest-border"], light["rest-track"])).toBeGreaterThanOrEqual(3.2);
    expect(contrastRatio(dark["rest-border"], dark["rest-track"])).toBeGreaterThanOrEqual(3.2);
  });

  const tones = ["blue", "olive", "purple", "green", "gray", "red", "pink", "yellow", "orange", "apricot", "brown", "slate"];

  it.each(tones)("meets >= 3.0:1 contrast for tone-%s --tone-bar in light and dark modes", (tone) => {
    const bars = parseToneBars(tone);
    expect(contrastRatio(bars.light, light.surface)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(bars.dark, dark.surface)).toBeGreaterThanOrEqual(3.0);
  });

  it.each(["olive", "yellow", "apricot", "slate"])("meets >= 3.2:1 contrast for updated light-mode tone-%s --tone-bar", (tone) => {
    const bars = parseToneBars(tone);
    expect(contrastRatio(bars.light, light.surface)).toBeGreaterThanOrEqual(3.2);
  });
});
