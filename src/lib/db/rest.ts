import { DEFAULT_REST_CONFIG, parseRestConfig, type RestConfig } from "../../shared/rest-window";
import type { RestSettingsUpdate } from "../../shared/schemas";
import { notFound } from "./errors";
import { parseSettings, settingsQuery, type Settings } from "./stats";

export const REST_KEYS = { windows: "rest_windows", decaf: "rest_decaf", enabled: "rest_enabled" } as const;

export interface RoasterRest {
  id: number;
  name: string;
  rest_min_days: number | null;
  bags: number;
}

export interface RestSettings extends RestConfig {
  defaults: RestConfig;
  roasters: RoasterRest[];
}

export function parseSettingsAndRest(rows: { key: string; value: string }[]): { settings: Settings; rest: RestConfig } {
  const settings = parseSettings(rows);
  const setting = new Map(rows.map((r) => [r.key, r.value]));
  const rest = parseRestConfig(
    setting.get(REST_KEYS.windows),
    setting.get(REST_KEYS.decaf),
    setting.get(REST_KEYS.enabled),
  );
  return { settings, rest };
}

export async function getSettingsAndRest(
  db: D1Database,
  userId: number,
): Promise<{ settings: Settings; rest: RestConfig }> {
  const { results } = await settingsQuery(db, userId).all<{ key: string; value: string }>();
  return parseSettingsAndRest(results);
}

const restConfigQuery = (db: D1Database, userId: number) =>
  db
    .prepare("SELECT key, value FROM settings WHERE user_id = ? AND key IN (?, ?, ?)")
    .bind(userId, REST_KEYS.windows, REST_KEYS.decaf, REST_KEYS.enabled);

function parseRestConfigRows(results: { key: string; value: string }[]): RestConfig {
  const value = (key: string) => results.find((r) => r.key === key)?.value;
  return parseRestConfig(value(REST_KEYS.windows), value(REST_KEYS.decaf), value(REST_KEYS.enabled));
}

export async function getRestConfig(db: D1Database, userId: number): Promise<RestConfig> {
  const { results } = await restConfigQuery(db, userId).all<{ key: string; value: string }>();
  return parseRestConfigRows(results);
}

export async function getRestSettings(db: D1Database, userId: number): Promise<RestSettings> {
  const [configRes, roastersRes] = await db.batch([
    restConfigQuery(db, userId),
    db
      .prepare(
        `SELECT r.id, r.name, r.rest_min_days,
                (SELECT count(*) FROM bags b WHERE b.user_id = r.user_id AND b.roaster_id = r.id) AS bags
           FROM roasters r
          WHERE r.user_id = ?
          ORDER BY bags DESC, r.name COLLATE NOCASE`,
      )
      .bind(userId),
  ]);
  const config = parseRestConfigRows(configRes.results as unknown as { key: string; value: string }[]);
  return { ...config, defaults: DEFAULT_REST_CONFIG, roasters: roastersRes.results as unknown as RoasterRest[] };
}

export async function saveRestConfig(db: D1Database, userId: number, patch: RestSettingsUpdate): Promise<RestConfig> {
  const upsert =
    "INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value";
  await db.batch([
    db.prepare(upsert).bind(userId, REST_KEYS.windows, JSON.stringify(patch.windows)),
    db.prepare(upsert).bind(userId, REST_KEYS.decaf, JSON.stringify(patch.decaf)),
  ]);
  return getRestConfig(db, userId);
}

export async function resetRestConfig(db: D1Database, userId: number): Promise<RestConfig> {
  await db
    .prepare("DELETE FROM settings WHERE user_id = ? AND key IN (?, ?)")
    .bind(userId, REST_KEYS.windows, REST_KEYS.decaf)
    .run();
  return getRestConfig(db, userId);
}

export async function setRestEnabled(db: D1Database, userId: number, enabled: boolean): Promise<void> {
  await db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(userId, REST_KEYS.enabled, enabled ? "1" : "0")
    .run();
}

export async function setRoasterRest(db: D1Database, userId: number, id: number, days: number | null): Promise<void> {
  const res = await db
    .prepare("UPDATE roasters SET rest_min_days = ? WHERE user_id = ? AND id = ?")
    .bind(days, userId, id)
    .run();
  if (!res.meta.changes) throw notFound("Roaster");
}
