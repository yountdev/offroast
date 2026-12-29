import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { etagMatches } from "../../../../lib/bag-image-cache";
import { readForm } from "../../../../lib/body";
import { MAX_IMAGE_BYTES, readBagImage, uploadBagImage } from "../../../../lib/scrape-image";

/** Room for the form around the photo. */
const FORM_BYTES = 16 * 1024;
const TOO_BIG = "Image must be under 5 MB.";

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

  const res = await uploadBagImage(
    env.BACKUPS,
    env.DB,
    locals.session!.userId,
    id,
    async () => {
      const parsed = await readForm(request, MAX_IMAGE_BYTES + FORM_BYTES);
      if (!parsed.ok) {
        return parsed.reason === "too-large"
          ? { ok: false, kind: "payload_too_large", reason: TOO_BIG }
          : { ok: false, kind: "bad_request", reason: "Invalid form data." };
      }
      const file = parsed.form.get("file");
      if (!(file instanceof File)) return { ok: false, kind: "bad_request", reason: "Missing image file." };
      if (file.size > MAX_IMAGE_BYTES) return { ok: false, kind: "payload_too_large", reason: TOO_BIG };
      return { ok: true, bytes: await file.arrayBuffer(), contentType: file.type };
    },
    typeof waitUntil === "function" ? waitUntil : undefined,
  );
  if (!res.ok) {
    if (res.kind === "not_found") return new Response("Not found", { status: 404 });
    return new Response(res.reason, { status: res.status });
  }
  return Response.json({ image_key: res.key });
};
