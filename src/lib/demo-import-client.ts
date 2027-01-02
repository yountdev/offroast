import { actions } from "astro:actions";
import type { AddedBags } from "../demo/added";
import { shrinkPhoto } from "./shrink-photo";

const UPLOAD_CONCURRENCY = 4;

export const DEMO_IMPORT_EXCLUDED_NOTE = "Orders, prices and demo settings stay behind.";

export type ImportAddedResult = { ok: true; count: number; missed: number } | { ok: false; error: string };

export type LoadAddedResult =
  | { status: "ready"; found: AddedBags }
  | { status: "empty" }
  | { status: "error"; error: string }
  | { status: "timeout"; error: string };

const LOAD_ERROR_MESSAGE = "Couldn’t check this browser’s demo bags. Reload to try again.";
const LOAD_TIMEOUT_MESSAGE = "Checking this browser’s demo bags took too long. Reload to try again.";

/** Formats the partial-import warning when one or more demo bag photos fail to upload. */
export function missedPhotosMessage(missed: number): string {
  return `Your bags are here, but ${missed === 1 ? "a photo" : `${missed} photos`} didn’t copy. You can add ${missed === 1 ? "it" : "them"} from each bag’s page.`;
}

/**
 * Lazily loads browser-saved demo bags, bounding the read so a slow WASM/IndexedDB
 * load never holds up the account UI. Returns a structured status for ready, empty,
 * error, or timeout outcomes and closes any handle that resolves after a timeout.
 */
export async function loadAddedBags(timeoutMs = 10_000): Promise<LoadAddedResult> {
  // Keep browser-only sql.js WASM (?url) out of the Cloudflare Worker SSR graph.
  if (import.meta.env.SSR && import.meta.env.MODE !== "test") return { status: "empty" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const read: Promise<LoadAddedResult> = import("../demo/added")
    .then((demo) => demo.readAddedBags())
    .then((found): LoadAddedResult => {
      if (timedOut) {
        try {
          found?.close();
        } catch {}
        return { status: "timeout", error: LOAD_TIMEOUT_MESSAGE };
      }
      return found ? { status: "ready", found } : { status: "empty" };
    })
    .catch((): LoadAddedResult => ({ status: "error", error: LOAD_ERROR_MESSAGE }));
  const limit = new Promise<LoadAddedResult>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve({ status: "timeout", error: LOAD_TIMEOUT_MESSAGE });
    }, timeoutMs);
  });
  try {
    return await Promise.race([read, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Copies demo bags into the signed-in account and uploads any saved browser photos
 * with bounded concurrency.
 */
export async function importAddedBags(
  found: AddedBags,
  onProgress: (message: string) => void,
): Promise<ImportAddedResult> {
  onProgress("Copying…");
  try {
    const result = await actions.account
      .importDemoBags({ bags: found.bags.map(({ title: _, ...bag }) => bag) })
      .catch(() => null);
    if (!result || result.error) {
      return { ok: false, error: result?.error?.message ?? "The connection dropped. Try again." };
    }
    // A bag whose photo didn't copy is offered again, so the photo can be retried.
    const failed = new Set<string>();
    const photos: { id: number; key: string; photo: File }[] = [];
    for (const { id, key, photo: wanted } of result.data.bags) {
      if (!wanted) continue;
      try {
        const photo = found.photo(key);
        if (photo) photos.push({ id, key, photo });
      } catch {
        failed.add(key);
      }
    }
    if (photos.length) {
      let nextPhoto = 0;
      let finished = 0;
      onProgress(`Copying photos (0/${photos.length})…`);
      const uploadOne = async ({ id, key, photo }: (typeof photos)[number]) => {
        try {
          const form = new FormData();
          form.set("file", await shrinkPhoto(photo));
          const sent = await fetch(`/api/bags/${id}/image`, { method: "POST", body: form }).catch(() => null);
          if (!sent?.ok) failed.add(key);
        } catch {
          failed.add(key);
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
    try {
      found.markImported(result.data.bags.map((bag) => bag.key).filter((key) => !failed.has(key)));
    } catch {}
    return { ok: true, count: result.data.bags.length, missed: failed.size };
  } finally {
    onProgress("");
  }
}
