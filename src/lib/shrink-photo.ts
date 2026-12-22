const MAX_SIDE = 1600;
const SMALL_ENOUGH = 400 * 1024;

/** Shrinks a large photo before upload. Falls back to the original when the browser can't read or encode it. */
export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size <= SMALL_ENOUGH || file.type === "image/gif") return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    // Safari can't write WebP and hands back a PNG instead.
    let blob = await encode("image/webp");
    if (blob?.type !== "image/webp") {
      // JPEG turns transparent areas black without something behind them.
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      blob = await encode("image/jpeg");
    }
    return blob && blob.size < file.size ? new File([blob], "photo", { type: blob.type }) : file;
  } catch {
    return file;
  }
}
