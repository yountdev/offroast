import { actions } from "astro:actions";
import type { AddedBags } from "../demo/added";
import { shrinkPhoto } from "./shrink-photo";

const UPLOAD_CONCURRENCY = 4;

export type ImportAddedResult = { ok: true; count: number; missed: number } | { ok: false; error: string };

/**
 * Copies demo bags into the signed-in account and uploads any saved browser photos
 * with bounded concurrency.
 */
export async function importAddedBags(
  found: AddedBags,
  onProgress: (message: string) => void,
): Promise<ImportAddedResult> {
  onProgress("Copying…");
  const result = await actions.account
    .importDemoBags({ bags: found.bags.map(({ title: _, ...bag }) => bag) })
    .catch(() => null);
  if (!result || result.error) {
    onProgress("");
    return { ok: false, error: result?.error?.message ?? "The connection dropped. Try again." };
  }
  const photos: { id: number; photo: File }[] = [];
  for (const { id, key } of result.data.bags) {
    const photo = found.photo(key);
    if (photo) photos.push({ id, photo });
  }
  let missed = 0;
  if (photos.length) {
    let nextPhoto = 0;
    let finished = 0;
    onProgress(`Copying photos (0/${photos.length})…`);
    const uploadOne = async ({ id, photo }: { id: number; photo: File }) => {
      try {
        const form = new FormData();
        form.set("file", await shrinkPhoto(photo));
        const sent = await fetch(`/api/bags/${id}/image`, { method: "POST", body: form }).catch(() => null);
        if (!sent?.ok) missed++;
      } catch {
        missed++;
      } finally {
        finished++;
        onProgress(`Copying photos (${finished}/${photos.length})…`);
      }
    };
    const worker = async () => {
      while (nextPhoto < photos.length) {
        await uploadOne(photos[nextPhoto++]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, photos.length) }, worker));
  }
  onProgress("");
  return { ok: true, count: result.data.bags.length, missed };
}
