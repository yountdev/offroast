import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { buildExport, exportFileName } from "../../lib/db/export";
import { todayIn } from "../../shared/dates";

export const GET: APIRoute = async () => {
  const file = await buildExport(env.DB);
  return new Response(JSON.stringify(file, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(todayIn())}"`,
    },
  });
};
