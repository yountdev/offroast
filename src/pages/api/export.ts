import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import {
  buildExport,
  EXPORT_SECTIONS,
  exportFileName,
  isPartialExport,
  type BagState,
  type ExportOptions,
  type ExportSection,
} from "../../lib/db/export";
import { signedInRecently } from "../../lib/auth/step-up";
import { isIsoDate, todayIn } from "../../shared/dates";
import { BAG_STATES } from "../../shared/schemas";

const pick = <T extends string>(params: URLSearchParams, key: string, allowed: readonly T[]) =>
  params.getAll(key).filter((v): v is T => (allowed as readonly string[]).includes(v));

function readOptions(params: URLSearchParams): ExportOptions | string {
  // `scoped` marks a submitted form, so an empty checkbox group means "none", not "all"
  const scoped = params.has("scoped");
  const opts: ExportOptions = {};
  if (scoped || params.has("include")) opts.sections = pick<ExportSection>(params, "include", EXPORT_SECTIONS);
  if (scoped || params.has("state")) opts.states = pick<BagState>(params, "state", BAG_STATES);
  for (const [key, field] of [
    ["from", "roastedFrom"],
    ["to", "roastedTo"],
  ] as const) {
    const value = params.get(key)?.trim();
    if (!value) continue;
    if (!isIsoDate(value)) return `Use a YYYY-MM-DD date for "${key}".`;
    opts[field] = value;
  }
  if (opts.sections && !opts.sections.length) return "Pick at least one thing to export.";
  const withBags = !opts.sections || opts.sections.includes("bags");
  if (withBags && opts.roastedFrom && opts.roastedTo && opts.roastedFrom > opts.roastedTo)
    return "The start date is after the end date.";
  return opts;
}

export const GET: APIRoute = async ({ url, locals }) => {
  if (!signedInRecently(locals.session!)) return new Response("Sign in again to export your data.", { status: 403 });
  const opts = readOptions(url.searchParams);
  if (typeof opts === "string") return new Response(opts, { status: 400 });
  const file = await buildExport(env.DB, locals.session!.userId, new Date(), opts);
  return new Response(JSON.stringify(file, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(todayIn(locals.session!.timeZone), isPartialExport(opts))}"`,
    },
  });
};
