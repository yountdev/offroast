import { DAY, iso } from "../auth/time";
import { readFamily } from "../../shared/enums";
import { badRequest } from "./errors";

/** Tables a native client can mirror, each keyed the way its tombstones are (migrations/0016_sync.sql and later). */
export const SYNC_TABLES = [
  "bags",
  "bag_notes",
  "freezes",
  "bag_tags",
  "tags",
  "roasters",
  "origins",
  "sellers",
  "subscriptions",
  "orders",
  "settings",
] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

/** Tombstones older than this are pruned, so a client further behind starts over with a full copy. */
export const TOMBSTONE_RETENTION = 90 * DAY;

const SYNC_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export interface Tombstone {
  table: SyncTable;
  key: string;
  deleted_at: string;
}

export interface Changes {
  /** Pass back as `since` next time. */
  cursor: string;
  /** True when every row is included: replace the local copy instead of merging. */
  full: boolean;
  changes: Record<SyncTable, Record<string, unknown>[]>;
  deleted: Tombstone[];
}

/**
 * Rows changed at or after `since` and rows deleted at or after it, read in one batch so the cursor matches the rows.
 * The bound is inclusive because a write can land in the same millisecond as the cursor; rows at the cursor may
 * come back twice, which clients handle by upserting.
 */
export async function changesSince(
  db: D1Database,
  userId: number,
  since: string | null,
  now = Date.now(),
): Promise<Changes> {
  if (since !== null && !SINCE.test(since)) throw badRequest("Use the cursor from the last sync as `since`.");
  const full = since === null || Date.parse(since) < now - TOMBSTONE_RETENTION;
  const after = full ? "" : since!;

  const [cursorRow, tombstones, ...tables] = await db.batch([
    db.prepare(`SELECT ${SYNC_NOW} AS cursor`),
    db
      .prepare(
        "SELECT tbl, row_key, deleted_at FROM tombstones WHERE user_id = ? AND deleted_at >= ? ORDER BY deleted_at",
      )
      .bind(userId, full ? "9" : after),
    ...SYNC_TABLES.map((t) =>
      db.prepare(`SELECT * FROM ${t} WHERE user_id = ? AND changed_at >= ? ORDER BY changed_at`).bind(userId, after),
    ),
  ]);

  return {
    cursor: (cursorRow.results[0] as { cursor: string }).cursor,
    full,
    changes: Object.fromEntries(
      SYNC_TABLES.map((t, i) => [
        t,
        (tables[i].results as Record<string, unknown>[]).map(({ user_id: _, anchor_year: _year, ...row }) =>
          t === "tags" ? { ...row, family: readFamily(row.family, String(row.name)) } : row,
        ),
      ]),
    ) as Changes["changes"],
    deleted: (tombstones.results as { tbl: SyncTable; row_key: string; deleted_at: string }[]).map((r) => ({
      table: r.tbl,
      key: r.row_key,
      deleted_at: r.deleted_at,
    })),
  };
}

export async function pruneTombstones(db: D1Database, now = Date.now()) {
  await db
    .prepare("DELETE FROM tombstones WHERE deleted_at < ?")
    .bind(iso(now - TOMBSTONE_RETENTION))
    .run();
}
