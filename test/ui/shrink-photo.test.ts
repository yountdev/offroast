import { afterEach, describe, expect, it, vi } from "vitest";
import { shrinkPhoto } from "../../src/lib/shrink-photo";

const KIB = 1024;
const SMALL_ENOUGH = 400 * KIB;

function makeFile(size: number, type = "image/jpeg", name = "bag.jpg"): File {
  return new File([new Uint8Array(size)], name, { type });
}

interface MockCanvasOptions {
  width: number;
  height: number;
  toBlob: (type?: string, quality?: number) => Blob | null;
  getContextReturnsNull?: boolean;
}

function setupMocks({ width, height, toBlob, getContextReturnsNull = false }: MockCanvasOptions) {
  const close = vi.fn();
  const bitmap = { width, height, close } as unknown as ImageBitmap;
  const createImageBitmap = vi.fn(async () => bitmap);
  vi.stubGlobal("createImageBitmap", createImageBitmap);

  const fillRectCalls: Array<{
    args: [number, number, number, number];
    globalCompositeOperation: string;
    fillStyle: string;
  }> = [];

  const context = {
    globalCompositeOperation: "source-over",
    fillStyle: "#000",
    drawImage: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRectCalls.push({
        args: [x, y, w, h],
        globalCompositeOperation: context.globalCompositeOperation,
        fillStyle: context.fillStyle,
      });
    }),
  };

  const toBlobCalls: Array<{ type?: string; quality?: number }> = [];
  let createdCanvas: HTMLCanvasElement | null = null;
  const origCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
    const el = origCreateElement(tagName, options);
    if (tagName.toLowerCase() === "canvas") {
      const canvas = el as HTMLCanvasElement;
      createdCanvas = canvas;
      canvas.getContext = vi.fn(() =>
        getContextReturnsNull ? null : (context as unknown as CanvasRenderingContext2D),
      ) as unknown as typeof canvas.getContext;
      canvas.toBlob = vi.fn((callback: BlobCallback, type?: string, quality?: number) => {
        toBlobCalls.push({ type, quality });
        callback(toBlob(type, quality));
      });
    }
    return el;
  }) as typeof document.createElement);

  return {
    bitmap,
    close,
    createImageBitmap,
    context,
    fillRectCalls,
    toBlobCalls,
    getCanvas: () => createdCanvas,
  };
}

describe("shrinkPhoto", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("passes through files at or under 400 KiB without decoding", async () => {
    const createImageBitmap = vi.fn();
    vi.stubGlobal("createImageBitmap", createImageBitmap);

    const tiny = makeFile(100 * KIB);
    const exactBoundary = makeFile(SMALL_ENOUGH);

    expect(await shrinkPhoto(tiny)).toBe(tiny);
    expect(await shrinkPhoto(exactBoundary)).toBe(exactBoundary);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it("passes through GIF files larger than 400 KiB without decoding", async () => {
    const createImageBitmap = vi.fn();
    vi.stubGlobal("createImageBitmap", createImageBitmap);

    const gif = makeFile(600 * KIB, "image/gif", "anim.gif");
    expect(await shrinkPhoto(gif)).toBe(gif);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it("downscales landscape photos proportionally to 1600 px, closes the bitmap, and encodes WebP", async () => {
    const file = makeFile(500 * KIB);
    const { bitmap, close, createImageBitmap, context, toBlobCalls, getCanvas } = setupMocks({
      width: 3200,
      height: 1600,
      toBlob: (type) => new Blob([new Uint8Array(120 * KIB)], { type }),
    });

    const result = await shrinkPhoto(file);

    expect(createImageBitmap).toHaveBeenCalledWith(file, { imageOrientation: "from-image" });
    expect(getCanvas()?.width).toBe(1600);
    expect(getCanvas()?.height).toBe(800);
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 800);
    expect(close).toHaveBeenCalledTimes(1);
    expect(toBlobCalls).toEqual([{ type: "image/webp", quality: 0.85 }]);
    expect(context.fillRect).not.toHaveBeenCalled();

    expect(result).not.toBe(file);
    expect(result.name).toBe("photo");
    expect(result.type).toBe("image/webp");
    expect(result.size).toBe(120 * KIB);
  });

  it("downscales portrait photos proportionally to 1600 px on the tall side", async () => {
    const file = makeFile(500 * KIB);
    const { context, getCanvas } = setupMocks({
      width: 1200,
      height: 2400,
      toBlob: (type) => new Blob([new Uint8Array(150 * KIB)], { type }),
    });

    const result = await shrinkPhoto(file);

    expect(getCanvas()?.width).toBe(800);
    expect(getCanvas()?.height).toBe(1600);
    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 1600);
    expect(result.type).toBe("image/webp");
  });

  it("does not upscale photos whose longest side is already under 1600 px", async () => {
    const file = makeFile(500 * KIB);
    const { getCanvas } = setupMocks({
      width: 1200,
      height: 900,
      toBlob: (type) => new Blob([new Uint8Array(150 * KIB)], { type }),
    });

    await shrinkPhoto(file);

    expect(getCanvas()?.width).toBe(1200);
    expect(getCanvas()?.height).toBe(900);
  });

  it("falls back to JPEG with a white destination-over background when WebP returns PNG (Safari)", async () => {
    const file = makeFile(600 * KIB, "image/png", "transparent.png");
    const { fillRectCalls, toBlobCalls, close } = setupMocks({
      width: 2000,
      height: 1000,
      toBlob: (type) => {
        if (type === "image/webp") return new Blob([new Uint8Array(500 * KIB)], { type: "image/png" });
        return new Blob([new Uint8Array(180 * KIB)], { type: "image/jpeg" });
      },
    });

    const result = await shrinkPhoto(file);

    expect(close).toHaveBeenCalledTimes(1);
    expect(toBlobCalls).toEqual([
      { type: "image/webp", quality: 0.85 },
      { type: "image/jpeg", quality: 0.85 },
    ]);
    expect(fillRectCalls).toEqual([
      {
        args: [0, 0, 1600, 800],
        globalCompositeOperation: "destination-over",
        fillStyle: "#fff",
      },
    ]);
    expect(result).not.toBe(file);
    expect(result.name).toBe("photo");
    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBe(180 * KIB);
  });

  it("falls back to JPEG when WebP toBlob returns null", async () => {
    const file = makeFile(500 * KIB);
    const { fillRectCalls, toBlobCalls } = setupMocks({
      width: 1000,
      height: 1000,
      toBlob: (type) => {
        if (type === "image/webp") return null;
        return new Blob([new Uint8Array(200 * KIB)], { type: "image/jpeg" });
      },
    });

    const result = await shrinkPhoto(file);

    expect(toBlobCalls).toEqual([
      { type: "image/webp", quality: 0.85 },
      { type: "image/jpeg", quality: 0.85 },
    ]);
    expect(fillRectCalls).toHaveLength(1);
    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBe(200 * KIB);
  });

  it("returns the original file when the encoded blob is not smaller than the input", async () => {
    const file = makeFile(450 * KIB);
    setupMocks({
      width: 1600,
      height: 1200,
      toBlob: (type) => new Blob([new Uint8Array(450 * KIB)], { type }),
    });

    expect(await shrinkPhoto(file)).toBe(file);

    setupMocks({
      width: 1600,
      height: 1200,
      toBlob: (type) => {
        if (type === "image/webp") return new Blob([new Uint8Array(500 * KIB)], { type: "image/png" });
        return new Blob([new Uint8Array(460 * KIB)], { type: "image/jpeg" });
      },
    });

    expect(await shrinkPhoto(file)).toBe(file);
  });

  it("returns the original file when encoding yields null for both WebP and JPEG", async () => {
    const file = makeFile(500 * KIB);
    setupMocks({
      width: 1600,
      height: 1200,
      toBlob: () => null,
    });

    expect(await shrinkPhoto(file)).toBe(file);
  });

  it("returns the original file when createImageBitmap rejects or canvas context is unavailable", async () => {
    const file = makeFile(500 * KIB);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("corrupt image");
      }),
    );
    expect(await shrinkPhoto(file)).toBe(file);

    setupMocks({
      width: 1600,
      height: 1200,
      toBlob: () => null,
      getContextReturnsNull: true,
    });
    expect(await shrinkPhoto(file)).toBe(file);
  });
});
