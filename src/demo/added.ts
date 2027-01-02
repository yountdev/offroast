import type { Database } from "sql.js";
import type { DemoBag } from "../shared/demo-bags";
import { readSnapshot } from "./database";

export interface AddedBags {
  bags: (DemoBag & { title: string })[];
  photo(key: string): File | null;
  /** Stops offering these bags in this browser. The demo keeps them. */
  markImported(keys: string[]): void;
  /** Releases the underlying SQLite database handle. Safe to call more than once. */
  close(): void;
}

const IMPORTED = "offroast:imported-demo-bags";

// SQLite reuses ids, so the creation time is part of a bag's identity.
function imported(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(IMPORTED) ?? "[]"));
  } catch {
    return new Set();
  }
}

const rows = (sql: Database, query: string) => {
  const [result] = sql.exec(query);
  return result ? result.values.map((values) => Object.fromEntries(result.columns.map((c, i) => [c, values[i]]))) : [];
};

/** The bags someone added in the demo, without the samples it came with. SQLite can reuse a deleted sample's id, so its creation time has to match too. */
export function addedBags(sql: Database, skip = new Set<string>()): AddedBags["bags"] {
  const added = rows(
    sql,
    `SELECT CAST(b.id AS TEXT) AS key, b.name, b.state, b.caffeine, b.decaf_method, b.low_caf_reason, b.product_url, r.name AS roaster, r.rest_min_days AS roaster_rest, o.name AS origin,
            b.region, b.producer, b.farm, b.amount_g, b.roast_date, b.roast_level, b.agtron, b.rest_days, b.opened_on, b.emptied_on, b.created_at
       FROM bags b LEFT JOIN roasters r ON r.id = b.roaster_id LEFT JOIN origins o ON o.id = b.origin_id
      WHERE NOT EXISTS (SELECT 1 FROM sample_bags s WHERE s.id = b.id AND s.created_at = b.created_at)
      ORDER BY b.id`,
  );
  const bags = added.filter((bag) => !skip.has(`${bag.key} ${bag.created_at}`)).slice(0, 200);
  // The saved demo can be from before notes had a position.
  const order = rows(sql, "PRAGMA table_info(bag_tags)").some((c) => c.name === "position")
    ? "bt.position, bt.rowid"
    : "bt.rowid";
  // Or from before there were notes on bags.
  const hasNotes = rows(sql, "PRAGMA table_info(bag_notes)").length > 0;
  return bags.map(({ created_at: _, ...bag }) => {
    const id = Number(bag.key);
    return {
      ...bag,
      title: String(bag.name || [bag.roaster, bag.origin].filter(Boolean).join(", ") || "Unnamed bag"),
      tags: rows(
        sql,
        `SELECT t.kind, t.name, t.family FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.bag_id = ${id} ORDER BY ${order}`,
      ),
      freezes: rows(
        sql,
        `SELECT started_on, ended_on, state_before, mode FROM freezes WHERE bag_id = ${id} ORDER BY id`,
      ),
      notes: hasNotes ? rows(sql, `SELECT body, created_at FROM bag_notes WHERE bag_id = ${id} ORDER BY id`) : [],
    } as unknown as AddedBags["bags"][number];
  });
}

/** Reads this browser's demo, or null when there's nothing to bring along. Never creates or changes it. */
export async function readAddedBags(): Promise<AddedBags | null> {
  const snapshot = await readSnapshot();
  if (!snapshot) return null;
  const [{ default: init }, { default: wasm }] = await Promise.all([
    import("sql.js"),
    import("sql.js/dist/sql-wasm.wasm?url"),
  ]);
  const SQL = await init({ locateFile: () => wasm });
  const sql = new SQL.Database(snapshot);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      sql.close();
    } catch {}
  };
  let bags: AddedBags["bags"];
  try {
    bags = addedBags(sql, imported());
  } catch (error) {
    close();
    throw error;
  }
  if (!bags.length) {
    close();
    return null;
  }
  return {
    bags,
    close,
    markImported(keys) {
      if (closed) return;
      const done = imported();
      for (const key of keys) {
        try {
          const [bag] = rows(sql, `SELECT created_at FROM bags WHERE id = ${Number(key)}`);
          if (bag) done.add(`${key} ${bag.created_at}`);
        } catch {}
      }
      try {
        localStorage.setItem(IMPORTED, JSON.stringify([...done]));
      } catch {}
    },
    photo(key) {
      if (closed) return null;
      try {
        const [photo] = rows(
          sql,
          `SELECT p.data, p.mime FROM photos p JOIN bags b ON b.image_key = p.key WHERE b.id = ${Number(key)}`,
        );
        return photo
          ? new File([new Uint8Array(photo.data as Uint8Array)], "photo", { type: String(photo.mime) })
          : null;
      } catch {
        return null;
      }
    },
  };
}
