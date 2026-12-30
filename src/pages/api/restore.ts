import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { asDbError, DbError } from "../../lib/db/errors";
import { signedInRecently } from "../../lib/auth/step-up";
import { previewRestore, REVIEW_STALE_MESSAGE, restoreBackup } from "../../lib/db/restore";
import { beforeScrape, beforeWrite } from "../../lib/limits";
import { MAX_BACKUP_BYTES, parseBackupData, restoreRequest } from "../../shared/backup";

/** Small envelope allowance for `{ backup, choices }` wrapper around a 5 MiB backup file. */
const MAX_REQUEST_BYTES = MAX_BACKUP_BYTES + 256 * 1024;

const DB_ERROR_STATUS: Record<DbError["code"], number> = {
  BAD_REQUEST: 400,
  CONFLICT: 409,
  NOT_FOUND: 404,
  SERVICE_UNAVAILABLE: 503,
  TOO_MANY_REQUESTS: 429,
};

function jsonError(status: number, error: string, code?: string) {
  return Response.json(code ? { code, error } : { error }, { status });
}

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

export const POST: APIRoute = async ({ request, locals }) => {
  const session = locals.session!;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return jsonError(413, "This backup file is too large (maximum 5 MB).");
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonError(400, "Couldn't read the backup request.");
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_REQUEST_BYTES) {
    return jsonError(413, "This backup file is too large (maximum 5 MB).");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return jsonError(400, "Couldn't read this file as JSON.");
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return jsonError(400, "Invalid restore request.");
  }

  const { backup } = payload as { backup?: unknown };
  const asked = restoreRequest.safeParse(payload);
  if (!asked.success) {
    const first = asked.error.issues[0];
    const message = first?.path[0] === "reviewed" ? first.message : "Invalid restore request.";
    return jsonError(400, message);
  }
  const { preview, choices, reviewed } = asked.data;
  if (!preview && !signedInRecently(session)) {
    return jsonError(403, "Sign in again to restore a backup.", "FORBIDDEN");
  }

  try {
    if (preview) {
      await beforeScrape(env.DB, session.userId);
    } else {
      await beforeWrite(env.DB, session.userId);
    }

    const parsed = parseBackupData(backup);
    if (!parsed.ok) {
      return jsonError(400, parsed.error);
    }

    const needsPhotos = parsed.data.bags?.some((b) => b.image_key !== null) ?? false;
    const photos = needsPhotos ? await photoSizes(env.BACKUPS, session.userId) : new Map<string, number>();

    if (preview) {
      return Response.json({ ok: true, ...(await previewRestore(env.DB, session.userId, parsed.data, photos)) });
    }
    const summary = await restoreBackup(env.DB, session.userId, parsed.data, new Date(), photos, choices, reviewed);
    return Response.json({ ok: true, summary });
  } catch (thrown) {
    const err = asDbError(thrown);
    if (err instanceof DbError) {
      const code = err.code === "CONFLICT" && err.message === REVIEW_STALE_MESSAGE ? "REVIEW_STALE" : err.code;
      return jsonError(DB_ERROR_STATUS[err.code] ?? 400, err.message, code);
    }
    throw err;
  }
};
