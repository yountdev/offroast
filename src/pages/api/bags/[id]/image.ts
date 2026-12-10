import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { storeBagImageBytes } from "../../../../lib/scrape-image";

export const GET: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const row = await env.DB.prepare("SELECT image_key FROM bags WHERE id = ?").bind(id).first<{ image_key: string | null }>();
  if (!row?.image_key) return new Response("Not found", { status: 404 });

  const obj = await env.BACKUPS.get(row.image_key);
  if (!obj) return new Response("Not found", { status: 404 });

  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: obj.httpEtag,
    },
  });
};

export const POST: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  const row = await env.DB.prepare("SELECT image_key FROM bags WHERE id = ?").bind(id).first<{ image_key: string | null }>();
  if (!row) return new Response("Not found", { status: 404 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return new Response("Missing image file.", { status: 400 });

  const res = await storeBagImageBytes(env.BACKUPS, env.DB, id, await file.arrayBuffer(), file.type, row.image_key);
  if (!res.ok) return new Response(res.reason, { status: 400 });
  return Response.json({ image_key: res.key });
};
