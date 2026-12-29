import { NETWORK_ERROR, demo, upload } from "./client";

const MAX_UPLOAD_ERROR_LENGTH = 200;
const UPLOAD_FAILED = "Upload failed.";

export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/gif";
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPE_RE = /^image\/(jpeg|png|webp|avif|gif)$/i;

export function validatePhotoFile(file: File): string | null {
  if (file.type && !PHOTO_TYPE_RE.test(file.type)) return "Choose a JPEG, PNG, WebP, AVIF, or GIF image.";
  if (file.size > MAX_PHOTO_BYTES) return "Choose an image under 5 MB.";
  return null;
}

async function readUploadError(res: Response): Promise<string> {
  const contentType = res.headers?.get?.("content-type")?.trim().toLowerCase() ?? "";
  if (contentType && !contentType.startsWith("text/plain")) return UPLOAD_FAILED;
  const text = (await res.text()).trim();
  if (!text || /<[a-z!/][\s\S]*>/i.test(text) || text.length > MAX_UPLOAD_ERROR_LENGTH) return UPLOAD_FAILED;
  return text;
}

export async function uploadBagPhoto(
  bagId: number,
  file: File,
): Promise<{ ok: true; imageKey: string } | { ok: false; error: string }> {
  try {
    const form = new FormData();
    form.set("file", file);
    const res = demo
      ? await upload(bagId, file)
      : await fetch(`/api/bags/${bagId}/image`, { method: "POST", body: form });
    if (!res.ok) {
      return { ok: false, error: await readUploadError(res) };
    }
    let imageKey = `upload-${bagId}`;
    try {
      const data = (await res.json()) as { image_key?: string };
      if (data.image_key) imageKey = data.image_key;
    } catch {}
    return { ok: true, imageKey };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}
