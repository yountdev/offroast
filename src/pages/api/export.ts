import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { exportOptionsFrom, exportResponse } from "../../lib/db/export";
import { signedInRecently } from "../../lib/auth/step-up";

export const GET: APIRoute = async ({ url, locals }) => {
  if (!signedInRecently(locals.session!)) return new Response("Sign in again to export your data.", { status: 403 });
  const opts = exportOptionsFrom(url.searchParams);
  if (typeof opts === "string") return new Response(opts, { status: 400 });
  return exportResponse(env.DB, locals.session!.userId, locals.session!.timeZone, opts);
};
