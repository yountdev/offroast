import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAVICON, TOUCH_ICON } from "../src/shared/brand";

const files = ["public/brand", "public/brand/logo"].flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".svg"))
    .map((f) => `${dir}/${f}`),
);

describe("logo files", () => {
  // Safari draws masks and clip paths at low resolution, which smeared the bean.
  it.each([...files, "src/components/nav/Wordmark.svelte"])("%s is drawn with plain shapes", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/<(mask|clipPath|filter)\b/);
  });

  it("uses one version for the logo URLs and the manifest", () => {
    const manifest = readFileSync("public/manifest.webmanifest", "utf8");
    expect(manifest).toContain(`app-icon.svg${FAVICON.slice(FAVICON.indexOf("?"))}"`);
    expect(manifest).toContain(`"${TOUCH_ICON}"`);
  });
});
