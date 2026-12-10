// Usage: node scripts/verify-import.ts --local | --remote
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { todayIn } from "../src/shared/dates.ts";
import { restDays, type BagState } from "../src/shared/rest.ts";
import { readPages, type NotionExport } from "./notion-seed.ts";

const target = process.argv[2];
if (target !== "--local" && target !== "--remote") {
  console.error("Usage: node scripts/verify-import.ts --local | --remote");
  process.exit(1);
}

const query = <T>(sql: string): T[] =>
  JSON.parse(
    execFileSync("npx", ["wrangler", "d1", "execute", "coffee-tracker", target, "--json", "--command", sql], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  )[0].results;

const data = JSON.parse(readFileSync("scripts/data/notion-export.json", "utf8")) as NotionExport;
const pages = readPages(data);
const today = todayIn();
const problems: string[] = [];
const check = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) problems.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  return ok;
};

const [counts] = query<Record<string, number>>(`SELECT
  (SELECT count(*) FROM bags) AS bags,
  (SELECT count(*) FROM roasters) AS roasters,
  (SELECT count(*) FROM origins) AS origins,
  (SELECT count(*) FROM sources) AS sources,
  (SELECT count(*) FROM tags WHERE kind = 'processing') AS processing,
  (SELECT count(*) FROM tags WHERE kind = 'varietal') AS varietals,
  (SELECT count(*) FROM tags WHERE kind = 'tasting_note') AS tasting_notes`);
check("counts", counts, {
  bags: pages.length,
  roasters: data.schema.roasters.length,
  origins: data.schema.origins.length,
  sources: data.schema.sources.length,
  processing: data.schema.processing.length,
  varietals: data.schema.varietals.length,
  tasting_notes: data.schema.tasting_notes.length,
});

const families = query<{ name: string; family: string }>(
  "SELECT name, family FROM tags WHERE kind = 'tasting_note' ORDER BY id",
);
check("tasting note families", families.map((t) => [t.name, t.family]), data.schema.tasting_notes);

type Row = {
  notion_page_id: string; name: string; state: string; roaster: string | null; origin: string | null;
  source: string | null; amount_g: number; roast_date: string | null; tags: string | null; freezes: string | null;
};
const rows = query<Row>(`SELECT b.notion_page_id, b.name, b.state, r.name AS roaster, o.name AS origin, s.name AS source,
  b.amount_g, b.roast_date,
  (SELECT json_group_array(t.kind || ':' || t.name) FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.bag_id = b.id) AS tags,
  (SELECT json_group_array(json_array(f.started_on, f.ended_on)) FROM freezes f WHERE f.bag_id = b.id) AS freezes
  FROM bags b LEFT JOIN roasters r ON r.id = b.roaster_id LEFT JOIN origins o ON o.id = b.origin_id
  LEFT JOIN sources s ON s.id = b.source_id`);
const byId = new Map(rows.map((r) => [r.notion_page_id, r]));

const rested: [string, string, number | null][] = [];
for (const p of pages) {
  const row = byId.get(p.id);
  if (!check(`${p.name} exists`, Boolean(row), true) || !row) continue;
  const label = `${p.name} (${p.id})`;
  check(`${label} fields`, [row.name, row.state, row.roaster, row.origin, row.source, row.amount_g, row.roast_date], [
    p.name, p.state.toLowerCase(), p.roaster, p.origin, p.source, p.amount_g, p.roast_date,
  ]);
  const want = [
    ...p.processing.map((n) => `processing:${n}`),
    ...p.varietals.map((n) => `varietal:${n}`),
    ...p.tasting_notes.map((n) => `tasting_note:${n}`),
  ].sort();
  check(`${label} tags`, (JSON.parse(row.tags ?? "[]") as string[]).sort(), want);

  const freezes = JSON.parse(row.freezes ?? "[]") as [string, string | null][];
  const wantFreezes = p.frozen_start
    ? [[p.frozen_start, p.frozen_end ?? (p.state === "Frozen" ? null : today)]]
    : [];
  check(`${label} freezes`, freezes, wantFreezes);

  const { days_rested } = restDays(
    {
      state: row.state as BagState,
      roast_date: row.roast_date,
      freezes: freezes.map(([started_on, ended_on]) => ({ started_on, ended_on })),
    },
    today,
  );
  if (row.state !== "empty") rested.push([p.name, row.state, days_rested]);
}

const perState = query<{ state: string; n: number }>("SELECT state, count(*) AS n FROM bags GROUP BY state ORDER BY state");
console.log("Bags by state:", Object.fromEntries(perState.map((r) => [r.state, r.n])));
console.log(`Days rested on ${today} for bags on hand:`);
for (const [name, state, days] of rested.sort((a, b) => (b[2] ?? -1) - (a[2] ?? -1))) {
  console.log(`  ${String(days).padStart(4)}  ${state.padEnd(6)}  ${name}`);
}

if (problems.length) {
  console.error(`\n${problems.length} problems:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`\nAll ${pages.length} bags match the export.`);
