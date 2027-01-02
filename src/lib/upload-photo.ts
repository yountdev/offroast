import type { Attachment } from "svelte/attachments";
import { NETWORK_ERROR, demo, parseApiError, upload } from "./client";
import { shrinkPhoto } from "./shrink-photo";
import { showToast } from "./toast";

const MAX_UPLOAD_ERROR_LENGTH = 200;
const UPLOAD_FAILED = "Upload failed.";
const UNREADABLE_PHOTO_ERROR = "Couldn’t read that image. Try another file.";

export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/gif";
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPE_RE = /^image\/(jpeg|png|webp|avif|gif)$/i;

export function validatePhotoFile(file: File): string | null {
  if (file.type && !PHOTO_TYPE_RE.test(file.type)) return "Choose a JPEG, PNG, WebP, AVIF, or GIF image.";
  if (file.size > MAX_PHOTO_BYTES) return "Choose an image under 5 MB.";
  return null;
}

export async function preparePhotoFile(picked: File): Promise<{ ok: true; file: File } | { ok: false; error: string }> {
  let file: File;
  try {
    file = await shrinkPhoto(picked);
  } catch {
    return { ok: false, error: UNREADABLE_PHOTO_ERROR };
  }
  const invalid = validatePhotoFile(file);
  if (invalid) return { ok: false, error: invalid };
  return { ok: true, file };
}

async function readUploadError(res: Response): Promise<string> {
  const contentType = res.headers?.get?.("content-type")?.trim().toLowerCase() ?? "";
  if (contentType.startsWith("application/json"))
    return (await parseApiError(res, { fallback: UPLOAD_FAILED })).message;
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

interface ObjectUrlOwner {
  replace(blob: Blob): string;
  revoke(): void;
}

export function createObjectUrlOwner(): ObjectUrlOwner {
  let current: string | null = null;
  const revoke = () => {
    if (current) {
      URL.revokeObjectURL(current);
      current = null;
    }
  };
  const replace = (blob: Blob) => {
    revoke();
    current = URL.createObjectURL(blob);
    return current;
  };
  return { replace, revoke };
}

interface BagPhotoUploadHandlerOptions {
  getBagId: () => number | null;
  objectUrl: ObjectUrlOwner;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  onUploaded: (result: { previewUrl: string; imageKey: string }) => void;
}

export function createBagPhotoUploadHandler(options: BagPhotoUploadHandlerOptions): (event: Event) => Promise<void> {
  return async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    const bagId = options.getBagId();
    if (!picked || bagId === null) return;
    options.setBusy(true);
    options.setError("");
    try {
      const prepared = await preparePhotoFile(picked);
      if (!prepared.ok) {
        options.setError(prepared.error);
        return;
      }
      const res = await uploadBagPhoto(bagId, prepared.file);
      if (!res.ok) {
        options.setError(res.error);
        return;
      }
      const previewUrl = options.objectUrl.replace(prepared.file);
      options.onUploaded({ previewUrl, imageKey: res.imageKey });
      showToast("Photo uploaded.", { tone: "open" });
    } catch {
      options.setError(NETWORK_ERROR);
    } finally {
      options.setBusy(false);
      input.value = "";
    }
  };
}

interface ImageWatcherOptions {
  completeCheck: "sync" | "decode";
  onStatus: (status: "loaded" | "failed", img: HTMLImageElement) => void;
}

export function createImageWatcher(options: ImageWatcherOptions): Attachment<HTMLImageElement> {
  return (img) => {
    let active = true;
    const onLoad = () => {
      options.onStatus("loaded", img);
    };
    const onError = () => {
      options.onStatus("failed", img);
    };
    img.addEventListener("load", onLoad);
    img.addEventListener("error", onError);
    if (img.complete) {
      if (img.naturalWidth > 0) {
        onLoad();
      } else if (options.completeCheck === "sync") {
        onError();
      } else {
        // An image that failed before hydration never fires error again.
        img.decode?.().catch(() => active && img.isConnected && onError());
      }
    }
    return () => {
      active = false;
      img.removeEventListener("load", onLoad);
      img.removeEventListener("error", onError);
    };
  };
}
