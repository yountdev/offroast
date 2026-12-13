import { getRestConfig } from "./rest";
import { getSettings, type Settings } from "./stats";
import type { RestConfig } from "../../shared/rest-window";

export interface ExportFile {
  format: "offroast";
  version: 1;
  exported_at: string;
  settings: Settings;
  rest: RestConfig;
  roasters: { id: number; name: string; rest_min_days: number | null }[];
  origins: { id: number; name: string }[];
  tags: { id: number; kind: string; name: string; family: string | null }[];
  bags: Record<string, unknown>[];
  bag_tags: { bag_id: number; tag_id: number }[];
  freezes: { id: number; bag_id: number; started_on: string; ended_on: string | null; state_before: string; mode: string }[];
}

export async function buildExport(db: D1Database, now = new Date()): Promise<ExportFile> {
  const [settings, rest, [roasters, origins, tags, bags, bagTags, freezes]] = await Promise.all([
    getSettings(db),
    getRestConfig(db),
    db.batch([
      db.prepare("SELECT id, name, rest_min_days FROM roasters ORDER BY id"),
      db.prepare("SELECT id, name FROM origins ORDER BY id"),
      db.prepare("SELECT id, kind, name, family FROM tags ORDER BY id"),
      db.prepare(
        `SELECT id, name, state, caffeine, decaf_method, low_caf_reason, product_url, image_key, roaster_id, origin_id, amount_g, roast_date, roast_level, agtron, rest_days, opened_on, emptied_on, notion_page_id, created_at, updated_at
           FROM bags ORDER BY id`,
      ),
      db.prepare("SELECT bag_id, tag_id FROM bag_tags ORDER BY bag_id, tag_id"),
      db.prepare("SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes ORDER BY bag_id, id"),
    ]),
  ]);
  const rows = <T>(r: D1Result) => r.results as unknown as T[];
  return {
    format: "offroast",
    version: 1,
    exported_at: now.toISOString(),
    settings,
    rest,
    roasters: rows(roasters),
    origins: rows(origins),
    tags: rows(tags),
    bags: rows(bags),
    bag_tags: rows(bagTags),
    freezes: rows(freezes),
  };
}

export const exportFileName = (date: string) => `offroast-${date}.json`;
