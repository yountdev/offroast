import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { stripPhotoMetadata } from "../src/lib/photo-metadata";

const SECRET = "GPS-51.5007N";
const photo = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#a63" } }).withExif({
    IFD0: { Copyright: SECRET, Make: SECRET },
    IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" },
  });
const buffer = (b: Buffer) => new Uint8Array(b).buffer;
const strip = (b: Buffer, type: string) => {
  const result = stripPhotoMetadata(buffer(b), type);
  return result ? Buffer.from(result) : null;
};

describe("photo metadata", () => {
  it.each(["jpeg", "png", "webp"] as const)("removes details from a %s and keeps the picture", async (format) => {
    const before = await photo().toFormat(format).toBuffer();
    expect(before.includes(SECRET)).toBe(true);
    const after = strip(before, `image/${format}`);
    expect(after).not.toBeNull();
    expect(after!.includes(SECRET)).toBe(false);
    expect((await sharp(after!).metadata()).exif).toBeUndefined();
    expect(await sharp(after!).raw().toBuffer()).toEqual(await sharp(before).raw().toBuffer());
  });

  it("keeps a sideways JPEG the right way up", async () => {
    const before = await photo().withMetadata({ orientation: 6 }).jpeg({ progressive: true }).toBuffer();
    const after = strip(before, "image/jpeg");
    expect(after).not.toBeNull();
    expect((await sharp(after!).metadata()).orientation).toBe(6);
    const upright = await sharp(after!).rotate().toBuffer({ resolveWithObject: true });
    expect([upright.info.width, upright.info.height]).toEqual([20, 40]);
  });

  it("keeps the color profile and drops pictures added after the end", async () => {
    const plain = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#a63" } })
      .withIccProfile("p3")
      .jpeg()
      .toBuffer();
    const after = strip(Buffer.concat([plain, Buffer.from(SECRET)]), "image/jpeg");
    expect(after).not.toBeNull();
    expect(after!.includes(SECRET)).toBe(false);
    expect((await sharp(after!).metadata()).icc).toBeDefined();
  });

  it("leaves unsupported image types alone without logging", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const gif = Buffer.from("GIF89a...");
      expect(strip(gif, "image/gif")).toEqual(gif);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("returns null and logs errors for malformed JPEG, PNG, and WebP buffers", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const jpeg = await photo().jpeg().toBuffer();
      const png = await photo().png().toBuffer();
      const webp = await photo().webp().toBuffer();
      for (const [bytes, type] of [
        [Buffer.alloc(10, 7), "image/jpeg"],
        [jpeg.subarray(0, 30), "image/jpeg"],
        [Buffer.from([0xff, 0xd8, 0xff]), "image/jpg"],
        [png.subarray(0, 20), "image/png"],
        [Buffer.from("not-a-png"), "image/png"],
        [Buffer.from("RIFF"), "image/webp"],
        [webp.subarray(0, 20), "image/webp"],
      ] as const) {
        error.mockClear();
        expect(strip(Buffer.from(bytes), type), type).toBeNull();
        expect(error).toHaveBeenCalledOnce();
      }
    } finally {
      error.mockRestore();
    }
  });
});
