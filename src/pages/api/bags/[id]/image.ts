import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { etagMatches } from "../../../../lib/bag-image-cache";
import { readForm } from "../../../../lib/body";
import { DbError } from "../../../../lib/db/errors";
import { beforeBagWriteStatements, checkBeforeWrite, type WritePreflightResult } from "../../../../lib/limits";
import { imageBytesUsedQuery, MAX_IMAGE_BYTES, readBagImage, storeBagImageBytes } from "../../../../lib/scrape-image";

/** Room for the form around the photo. */
const FORM_BYTES = 16 * 1024;
const tooBig = () => new Response("Image must be under 5 MB.", { status: 413 });

export const GET: APIRoute = async ({ params, request, locals }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const obj = await readBagImage(env.BACKUPS, env.DB, locals.session!.userId, id);
  if (!obj) return new Response("Not found", { status: 404 });

  const headers = {
    "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg",
    "Cache-Control": "private, max-age=31536000, immutable",
    ETag: obj.httpEtag,
  };
  if (etagMatches(request.headers.get("If-None-Match"), obj.httpEtag)) {
    await obj.body?.cancel?.().catch(() => {});
    return new Response(null, { status: 304, headers });
  }
  return new Response(obj.body, { headers });
};

export const POST: APIRoute = async ({ params, request, locals }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const userId = locals.session!.userId;
  const [bagResult, modeResult, usesResult, usedResult] = await env.DB.batch([
    env.DB.prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?").bind(userId, id),
    ...beforeBagWriteStatements(env.DB, userId, id),
    imageBytesUsedQuery(env.DB, userId, id),
  ]);

  const row = bagResult.results[0] as { image_key: string | null } | undefined;
  if (!row) return new Response("Not found", { status: 404 });

  try {
    checkBeforeWrite(modeResult as WritePreflightResult, usesResult as WritePreflightResult);
  } catch (err) {
    if (err instanceof DbError)
      return new Response(err.message, { status: err.code === "SERVICE_UNAVAILABLE" ? 503 : 429 });
    throw err;
  }

  const parsed = await readForm(request, MAX_IMAGE_BYTES + FORM_BYTES);
  if (!parsed.ok) {
    return parsed.reason === "too-large" ? tooBig() : new Response("Invalid form data.", { status: 400 });
  }
  const file = parsed.form.get("file");
  if (!(file instanceof File)) return new Response("Missing image file.", { status: 400 });
  if (file.size > MAX_IMAGE_BYTES) return tooBig();

  const usedBytes = Number((usedResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const res = await storeBagImageBytes(
    env.BACKUPS,
    env.DB,
    userId,
    id,
    await file.arrayBuffer(),
    file.type,
    row.image_key,
    undefined,
    {
      usedBytes,
      defer: typeof waitUntil === "function" ? waitUntil : undefined,
    },
  );
  if (!res.ok) {
    const status = res.kind === "storage_unavailable" ? 503 : res.kind === "unsupported_media_type" ? 415 : 400;
    return new Response(res.reason, { status });
  }
  return Response.json({ image_key: res.key });
};
