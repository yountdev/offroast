import type { Session } from "./auth/sessions";
import { signedInRecently } from "./auth/step-up";
import { readCapped } from "./body";
import { asDbError, DbError } from "./db/errors";
import { previewRestore, REVIEW_STALE_MESSAGE, type RestoreSummary, restoreBackup } from "./db/restore";
import { beforeScrape, beforeWrite } from "./limits";
import { MAX_BACKUP_BYTES, parseBackupData, restoreRequest } from "../shared/backup";
import type { RestorePlan } from "../shared/restore-plan";

/** Small envelope allowance for `{ backup, choices }` wrapper around a 5 MiB backup file. */
const MAX_REQUEST_BYTES = MAX_BACKUP_BYTES + 256 * 1024;
const TOO_LARGE_MESSAGE = "This backup file is too large (maximum 5 MB).";

const DB_ERROR_STATUS: Record<DbError["code"], number> = {
  BAD_REQUEST: 400,
  CONFLICT: 409,
  NOT_FOUND: 404,
  SERVICE_UNAVAILABLE: 503,
  TOO_MANY_REQUESTS: 429,
};

export type RestoreErrorCode =
  | "BAD_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "REVIEW_STALE"
  | "PAYLOAD_TOO_LARGE"
  | "TOO_MANY_REQUESTS"
  | "SERVICE_UNAVAILABLE";

export type RestoreRequestResult =
  | { ok: true; kind: "preview"; plan: RestorePlan; reviewed: string }
  | { ok: true; kind: "merged"; summary: RestoreSummary }
  | { ok: false; status: number; code: RestoreErrorCode; webCode?: RestoreErrorCode; error: string };

/** The account's stored photos and their sizes. */
async function photoSizes(bucket: R2Bucket, userId: number) {
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: `users/${userId}/`, cursor });
    for (const object of page.objects) sizes.set(object.key, object.size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return sizes;
}

/** Shared preview and merge handler for both `POST /api/restore` and `POST /api/v1/restore`. */
export async function handleRestoreRequest(
  request: Request,
  env: { DB: D1Database; BACKUPS: R2Bucket },
  session: Session,
): Promise<RestoreRequestResult> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", error: TOO_LARGE_MESSAGE };
  }

  let body: ArrayBuffer | null;
  try {
    body = await readCapped(request, MAX_REQUEST_BYTES);
  } catch {
    return { ok: false, status: 400, code: "BAD_REQUEST", error: "Couldn't read the backup request." };
  }

  if (!body) {
    return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", error: TOO_LARGE_MESSAGE };
  }

  const rawText = new TextDecoder().decode(body);

  let payload: unknown;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, code: "BAD_REQUEST", error: "Couldn't read this file as JSON." };
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, status: 400, code: "BAD_REQUEST", error: "Invalid restore request." };
  }

  const { backup } = payload as { backup?: unknown };
  const asked = restoreRequest.safeParse(payload);
  if (!asked.success) {
    const first = asked.error.issues[0];
    const message = first?.path[0] === "reviewed" ? first.message : "Invalid restore request.";
    return { ok: false, status: 400, code: "BAD_REQUEST", error: message };
  }
  const { preview, choices, reviewed } = asked.data;
  if (!preview && !signedInRecently(session)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      webCode: "FORBIDDEN",
      error: "Sign in again to restore a backup.",
    };
  }

  try {
    if (preview) {
      await beforeScrape(env.DB, session.userId);
    } else {
      await beforeWrite(env.DB, session.userId);
    }

    const parsed = parseBackupData(backup);
    if (!parsed.ok) {
      return { ok: false, status: 400, code: "BAD_REQUEST", error: parsed.error };
    }

    const needsPhotos = parsed.data.bags?.some((b) => b.image_key !== null) ?? false;
    const photos = needsPhotos ? await photoSizes(env.BACKUPS, session.userId) : new Map<string, number>();

    if (preview) {
      const result = await previewRestore(env.DB, session.userId, parsed.data, photos);
      return { ok: true, kind: "preview", ...result };
    }
    const summary = await restoreBackup(env.DB, session.userId, parsed.data, new Date(), photos, choices, reviewed);
    return { ok: true, kind: "merged", summary };
  } catch (thrown) {
    const err = asDbError(thrown);
    if (err instanceof DbError) {
      const code: RestoreErrorCode =
        err.code === "CONFLICT" && err.message === REVIEW_STALE_MESSAGE ? "REVIEW_STALE" : err.code;
      return {
        ok: false,
        status: DB_ERROR_STATUS[err.code] ?? 400,
        code,
        webCode: code,
        error: err.message,
      };
    }
    throw err;
  }
}
