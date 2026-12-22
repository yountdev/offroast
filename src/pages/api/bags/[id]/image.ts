import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { readForm } from "../../../../lib/body";
import { DbError } from "../../../../lib/db/errors";
import { beforeWrite } from "../../../../lib/limits";
import { MAX_IMAGE_BYTES, readBagImage, storeBagImageBytes } from "../../../../lib/scrape-image";

/** Room for the form around the photo. */
const FORM_BYTES = 16 * 1024;
const tooBig = () => new Response("Image must be under 5 MB.", { status: 413 });

export const GET: APIRoute = async ({ params, locals }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const obj = await readBagImage(env.BACKUPS, env.DB, locals.session!.userId, id);
  if (!obj) return new Response("Not found", { status: 404 });

  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: obj.httpEtag,
    },
  });
};

export const POST: APIRoute = async ({ params, request, locals }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const row = await env.DB.prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?").bind(locals.session!.userId, id).first<{ image_key: string | null }>();
  if (!row) return new Response("Not found", { status: 404 });

  try {
    await beforeWrite(env.DB, locals.session!.userId);
  } catch (err) {
    if (err instanceof DbError) return new Response(err.message, { status: err.code === "SERVICE_UNAVAILABLE" ? 503 : 429 });
    throw err;
  }

  const form = await readForm(request, MAX_IMAGE_BYTES + FORM_BYTES);
  if (!form) return tooBig();
  const file = form.get("file");
  if (!(file instanceof File)) return new Response("Missing image file.", { status: 400 });
  if (file.size > MAX_IMAGE_BYTES) return tooBig();

  const res = await storeBagImageBytes(env.BACKUPS, env.DB, locals.session!.userId, id, await file.arrayBuffer(), file.type, row.image_key);
  if (!res.ok) return new Response(res.reason, { status: 400 });
  return Response.json({ image_key: res.key });
};
