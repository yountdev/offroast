import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { stripPhotoMetadata } from "../src/lib/photo-metadata";

const SECRET = "GPS-51.5007N";
const photo = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#a63" } }).withExif({
    IFD0: { Copyright: SECRET, Make: SECRET },
    IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" },
  });
const buffer = (b: Buffer) => new Uint8Array(b).buffer;
const strip = async (b: Buffer, type: string) => Buffer.from(stripPhotoMetadata(buffer(b), type));

describe("photo metadata", () => {
  it.each(["jpeg", "png", "webp"] as const)("removes details from a %s and keeps the picture", async (format) => {
    const before = await photo().toFormat(format).toBuffer();
    expect(before.includes(SECRET)).toBe(true);
    const after = await strip(before, `image/${format}`);
    expect(after.includes(SECRET)).toBe(false);
    expect((await sharp(after).metadata()).exif).toBeUndefined();
    expect(await sharp(after).raw().toBuffer()).toEqual(await sharp(before).raw().toBuffer());
  });

  it("keeps a sideways JPEG the right way up", async () => {
    const before = await photo().withMetadata({ orientation: 6 }).jpeg({ progressive: true }).toBuffer();
    const after = await strip(before, "image/jpeg");
    expect((await sharp(after).metadata()).orientation).toBe(6);
    const upright = await sharp(after).rotate().toBuffer({ resolveWithObject: true });
    expect([upright.info.width, upright.info.height]).toEqual([20, 40]);
  });

  it("keeps the color profile and drops pictures added after the end", async () => {
    const plain = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#a63" } })
      .withIccProfile("p3")
      .jpeg()
      .toBuffer();
    const after = await strip(Buffer.concat([plain, Buffer.from(SECRET)]), "image/jpeg");
    expect(after.includes(SECRET)).toBe(false);
    expect((await sharp(after).metadata()).icc).toBeDefined();
  });

  it("leaves other types and damaged files alone", async () => {
    const jpeg = await photo().jpeg().toBuffer();
    for (const [bytes, type] of [
      [Buffer.from("GIF89a..."), "image/gif"],
      [Buffer.alloc(10, 7), "image/jpeg"],
      [jpeg.subarray(0, 30), "image/jpeg"],
      [Buffer.from("RIFF"), "image/webp"],
    ] as const) {
      expect(await strip(Buffer.from(bytes), type)).toEqual(Buffer.from(bytes));
    }
  });
});
