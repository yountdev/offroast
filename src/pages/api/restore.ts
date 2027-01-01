import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleRestoreRequest } from "../../lib/restore";

export const POST: APIRoute = async ({ request, locals }) => {
  const result = await handleRestoreRequest(request, env, locals.session!);
  if (!result.ok) {
    return Response.json(result.webCode ? { code: result.webCode, error: result.error } : { error: result.error }, {
      status: result.status,
    });
  }
  if (result.kind === "preview") {
    return Response.json({ ok: true, plan: result.plan, reviewed: result.reviewed });
  }
  return Response.json({ ok: true, summary: result.summary });
};
