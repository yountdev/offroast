import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAVICON, TOUCH_ICON } from "../src/shared/brand";

interface ManifestIcon {
  src: string;
  sizes?: string;
  type?: string;
  purpose?: string;
}

interface ManifestShortcut {
  name: string;
  short_name?: string;
  url: string;
  icons?: ManifestIcon[];
}

interface WebManifest {
  id?: string;
  name?: string;
  short_name?: string;
  description?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  background_color?: string;
  theme_color?: string;
  icons?: ManifestIcon[];
  shortcuts?: ManifestShortcut[];
}

const files = ["public/brand", "public/brand/logo"].flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".svg"))
    .map((f) => `${dir}/${f}`),
);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  // PNG signature (8 bytes) + IHDR length (4 bytes) + "IHDR" (4 bytes) + width (4 bytes BE) + height (4 bytes BE)
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe("logo files", () => {
  // Safari draws masks and clip paths at low resolution, which smeared the bean.
  it.each([...files, "src/components/nav/Wordmark.svelte"])("%s is drawn with plain shapes", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/<(mask|clipPath|filter)\b/);
  });

  it("uses one version for the logo URLs and the manifest", () => {
    const version = FAVICON.slice(FAVICON.indexOf("?"));
    const versionPattern = new RegExp(`${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
    const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as WebManifest;
    const allIcons = [...(manifest.icons ?? []), ...(manifest.shortcuts ?? []).flatMap((s) => s.icons ?? [])];

    expect(TOUCH_ICON).toMatch(versionPattern);
    expect(existsSync(`public${TOUCH_ICON.split("?")[0]}`)).toBe(true);
    expect(readPngDimensions(`public${TOUCH_ICON.split("?")[0]}`)).toEqual({ width: 180, height: 180 });

    expect(allIcons.length).toBeGreaterThan(0);
    for (const icon of allIcons) {
      expect(icon.src).toMatch(versionPattern);
    }
  });
});

describe("web app manifest", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as WebManifest;

  it("defines required core metadata, colors, and shortcuts", () => {
    expect(manifest.id).toBe("/");
    expect(manifest.name).toBe("Off Roast");
    expect(manifest.short_name).toBe("Off Roast");
    expect(manifest.description).toBeTruthy();
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBe("#ffffff");
    expect(manifest.theme_color).toBe("#ffffff");

    const shortcutUrls = (manifest.shortcuts ?? []).map((s) => s.url);
    expect(shortcutUrls).toEqual(expect.arrayContaining(["/add", "/stats", "/all"]));
  });

  it("declares separate any and maskable 192x192 and 512x512 PNG icons that exist on disk", () => {
    const icons = manifest.icons ?? [];

    for (const icon of icons) {
      const purposes = (icon.purpose ?? "any").split(/\s+/).filter(Boolean);
      expect(purposes.includes("any") && purposes.includes("maskable")).toBe(false);

      const diskPath = `public${icon.src.split("?")[0]}`;
      expect(existsSync(diskPath), `${diskPath} should exist`).toBe(true);

      if (icon.type === "image/png" && icon.sizes) {
        const [expectedW, expectedH] = icon.sizes.split("x").map(Number);
        const { width, height } = readPngDimensions(diskPath);
        expect({ width, height }).toEqual({ width: expectedW, height: expectedH });
      }
    }

    for (const size of ["192x192", "512x512"]) {
      for (const purpose of ["any", "maskable"]) {
        expect(
          icons.some((icon) => icon.type === "image/png" && icon.sizes === size && icon.purpose === purpose),
          `manifest should include ${size} PNG icon with purpose "${purpose}"`,
        ).toBe(true);
      }
    }
  });
});
