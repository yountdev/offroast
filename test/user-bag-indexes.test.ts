import { readdir, readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { queryHistoryPage, updateBagForAction } from "../src/lib/db/bags";
import { listNotes } from "../src/lib/db/notes";
import { deleteBag } from "../src/lib/db/trash";
import { localBindings, localD1 } from "./helpers/d1";

interface CapturedStmt {
  sql: string;
  params: unknown[];
}

function traceDb(rawDb: D1Database) {
  const captured: CapturedStmt[] = [];
  const stmtMeta = new WeakMap<object, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();

  const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql, args);
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            captured.push({ sql, params });
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    stmtMeta.set(proxy, { raw, sql, params });
    return proxy;
  };

  const traced = new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => wrapStmt(target.prepare(sql), sql);
      }
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          const raws = stmts.map((s) => {
            const meta = stmtMeta.get(s);
            if (meta) captured.push({ sql: meta.sql, params: meta.params });
            return meta?.raw ?? s;
          });
          return target.batch(raws);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return { traced, captured };
}

async function explainPlan(db: D1Database, stmt: CapturedStmt): Promise<string> {
  const { results } = await db
    .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
    .bind(...stmt.params)
    .all<{ detail: string }>();
  return results.map((r) => r.detail).join("\n");
}

async function seedUserBagData(db: D1Database) {
  const stmts: D1PreparedStatement[] = [];

  for (const uid of [2, 3]) {
    stmts.push(
      db
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
        )
        .bind(uid, `user${uid}@example.com`, new Uint8Array([uid])),
    );
  }

  for (const uid of [OWNER_ID, 2, 3]) {
    const roasterId = uid * 100 + 1;
    const originId = uid * 100 + 1;
    stmts.push(
      db.prepare("INSERT INTO roasters (id, user_id, name) VALUES (?, ?, ?)").bind(roasterId, uid, `Roaster ${uid}`),
      db.prepare("INSERT INTO origins (id, user_id, name) VALUES (?, ?, ?)").bind(originId, uid, "Ethiopia"),
    );

    const tagBase = uid * 100;
    stmts.push(
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'processing', 'Washed', NULL)")
        .bind(tagBase + 1, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'varietal', 'Heirloom', NULL)")
        .bind(tagBase + 2, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', 'Jasmine', 'pink')")
        .bind(tagBase + 3, uid),
      db
        .prepare(
          "INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', 'Bergamot', 'yellow')",
        )
        .bind(tagBase + 4, uid),
    );

    for (let i = 1; i <= 25; i++) {
      const bagId = uid * 1000 + i;
      const day = String(i).padStart(2, "0");
      stmts.push(
        db
          .prepare(
            "INSERT INTO bags (id, user_id, name, roaster_id, origin_id, state, roast_date, amount_g) VALUES (?, ?, ?, ?, ?, 'open', ?, 250)",
          )
          .bind(bagId, uid, `Bag ${i}`, roasterId, originId, `2026-11-${day}`),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, tagBase + 1),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, tagBase + 2),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, tagBase + (i % 2 === 0 ? 3 : 4)),
        db
          .prepare("INSERT INTO bag_notes (user_id, bag_id, body, created_at) VALUES (?, ?, ?, ?)")
          .bind(
            uid,
            bagId,
            i === 25 ? "Bright bergamot aroma on V60" : `Dial-in note ${i} for washed ethiopia`,
            `2026-11-${day}T12:00:00.000Z`,
          ),
      );
    }
  }

  await db.batch(stmts);
}

describe("composite user-bag indexes (0035_user_bag_indexes.sql)", () => {
  const TODAY = "2026-12-10";

  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1({ isolated: true });
  }, 60_000);

  afterAll(() => d1?.dispose());

  test("applies cleanly on an existing database already populated at migration 0034 and keeps existing indexes", async () => {
    const mf = localBindings();
    try {
      const db = (await mf.getD1Database("DB")) as unknown as D1Database;
      const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
      const before = files.filter((f) => f < "0035_user_bag_indexes.sql");
      const target = files.filter((f) => f >= "0035_user_bag_indexes.sql");

      const applyFiles = async (list: string[]) => {
        for (const file of list) {
          const sql = await readFile(`migrations/${file}`, "utf8");
          const statements = sql
            .split(/;\s*(?:\n|$)/)
            .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
            .filter(Boolean);
          await db.batch(statements.map((s) => db.prepare(s)));
        }
      };

      await applyFiles(before);
      await seedUserBagData(db);
      await applyFiles(target);

      const { results } = await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('bag_tags_user_bag', 'bag_notes_user_bag', 'bag_tags_user', 'bag_notes_user', 'bag_notes_bag') ORDER BY name",
        )
        .all<{ name: string }>();
      expect(results.map((r) => r.name)).toEqual([
        "bag_notes_bag",
        "bag_notes_user",
        "bag_notes_user_bag",
        "bag_tags_user",
        "bag_tags_user_bag",
      ]);
    } finally {
      await mf.dispose();
    }
  }, 30_000);

  test("History search, flavor filtering, bag update tag deletion, bag deletion, and note listing use user-bag indexes before and after ANALYZE", async () => {
    await seedUserBagData(d1.db);

    const { traced, captured } = traceDb(d1.db);

    const singleWord = await queryHistoryPage(traced, OWNER_ID, TODAY, { q: "bergamot" }, 1, 10);
    expect(singleWord.filteredCount).toBeGreaterThan(0);
    expect(singleWord.inNotes.has(OWNER_ID * 1000 + 25)).toBe(true);

    const multiWord = await queryHistoryPage(traced, OWNER_ID, TODAY, { q: "washed ethiopia" }, 1, 10);
    expect(multiWord.filteredCount).toBeGreaterThan(0);

    const familyRes = await queryHistoryPage(traced, OWNER_ID, TODAY, { family: "pink" }, 1, 10);
    expect(familyRes.filteredCount).toBeGreaterThan(0);

    const clampedRes = await queryHistoryPage(traced, OWNER_ID, TODAY, { q: "bergamot" }, 99, 10);
    expect(clampedRes.page).toBe(clampedRes.totalPages);

    const updateTargetBagId = OWNER_ID * 1000 + 2;
    const updated = await updateBagForAction(
      traced,
      OWNER_ID,
      {
        id: updateTargetBagId,
        processing: ["Natural"],
        varietals: ["Gesha"],
        tasting_notes: ["Peach"],
      },
      TODAY,
    );
    expect(updated.bag.processing.map((t) => t.name)).toEqual(["Natural"]);
    expect(updated.bag.varietals.map((t) => t.name)).toEqual(["Gesha"]);
    expect(updated.bag.tasting_notes.map((t) => t.name)).toEqual(["Peach"]);

    // Verify other users' bags and other bags for OWNER_ID kept their tags.
    expect(
      await d1.db
        .prepare("SELECT count(*) AS n FROM bag_tags WHERE user_id = 2 AND bag_id = ?")
        .bind(2002)
        .first<number>("n"),
    ).toBe(3);

    const deleteTargetBagId = OWNER_ID * 1000 + 3;
    await deleteBag(traced, OWNER_ID, deleteTargetBagId);

    const notes = await listNotes(traced, OWNER_ID, OWNER_ID * 1000 + 1);
    expect(notes).toHaveLength(1);

    const singleWordBagQuery = captured.find(
      (c) =>
        /FROM bags b/i.test(c.sql) &&
        /FROM bag_tags bt/i.test(c.sql) &&
        /FROM bag_notes bn/i.test(c.sql) &&
        !/group_concat\(trim\(t\.name\)/i.test(c.sql),
    );
    const multiWordBagQuery = captured.find(
      (c) => /FROM bags b/i.test(c.sql) && /group_concat\(trim\(t\.name\)/i.test(c.sql),
    );
    const familyQuery = captured.find(
      (c) => /FROM bags b/i.test(c.sql) && /t\.kind\s*=\s*'tasting_note'/i.test(c.sql) && /COUNT\(\*\)/i.test(c.sql),
    );
    const inNotesQueries = captured.filter((c) => /SELECT DISTINCT bn\.bag_id FROM bag_notes bn/i.test(c.sql));
    const updateTagDeletes = captured.filter((c) =>
      /DELETE FROM bag_tags WHERE user_id = \? AND bag_id = \? AND\b/i.test(c.sql),
    );
    const deleteBagArchiveNotes = captured.find((c) => /INSERT INTO deleted_notes/i.test(c.sql));
    const deleteBagTags = captured.find((c) =>
      /^DELETE FROM bag_tags WHERE user_id = \? AND bag_id = \?$/i.test(c.sql.trim()),
    );
    const deleteBagNotes = captured.find((c) =>
      /^DELETE FROM bag_notes WHERE user_id = \? AND bag_id = \?$/i.test(c.sql.trim()),
    );
    const listNotesQuery = captured.find((c) =>
      /FROM bag_notes WHERE user_id = \? AND bag_id = \? ORDER BY created_at DESC/i.test(c.sql),
    );

    expect(singleWordBagQuery).toBeDefined();
    expect(multiWordBagQuery).toBeDefined();
    expect(familyQuery).toBeDefined();
    expect(inNotesQueries.length).toBeGreaterThanOrEqual(2);
    expect(updateTagDeletes).toHaveLength(3);
    expect(deleteBagArchiveNotes).toBeDefined();
    expect(deleteBagTags).toBeDefined();
    expect(deleteBagNotes).toBeDefined();
    expect(listNotesQuery).toBeDefined();

    const assertPlans = async (phase: string) => {
      const singleWordPlan = await explainPlan(d1.db, singleWordBagQuery!);
      expect(singleWordPlan, `${phase}: single-word search`).toMatch(
        /SEARCH bt USING (?:COVERING )?INDEX bag_tags_user_bag/,
      );
      expect(singleWordPlan, `${phase}: single-word search`).toMatch(
        /SEARCH bn USING (?:COVERING )?INDEX bag_notes_user_bag/,
      );
      expect(singleWordPlan, `${phase}: single-word search`).not.toMatch(/\bbag_tags_user\b/);
      expect(singleWordPlan, `${phase}: single-word search`).not.toMatch(/\bbag_notes_user\b/);

      const multiWordPlan = await explainPlan(d1.db, multiWordBagQuery!);
      expect(multiWordPlan, `${phase}: multi-word search (PROCESS_PART / VARIETY_PART)`).toMatch(
        /SEARCH bt USING (?:COVERING )?INDEX bag_tags_user_bag/,
      );
      expect(multiWordPlan, `${phase}: multi-word search`).toMatch(
        /SEARCH bn USING (?:COVERING )?INDEX bag_notes_user_bag/,
      );
      expect(multiWordPlan, `${phase}: multi-word search`).not.toMatch(/\bbag_tags_user\b/);
      expect(multiWordPlan, `${phase}: multi-word search`).not.toMatch(/\bbag_notes_user\b/);

      const familyPlan = await explainPlan(d1.db, familyQuery!);
      expect(familyPlan, `${phase}: flavor-family filter`).toMatch(
        /SEARCH bt USING (?:COVERING )?INDEX bag_tags_user_bag/,
      );
      expect(familyPlan, `${phase}: flavor-family filter`).not.toMatch(/\bbag_tags_user\b/);

      for (const stmt of inNotesQueries) {
        const plan = await explainPlan(d1.db, stmt);
        expect(plan, `${phase}: inNotes`).toMatch(/SEARCH bn USING (?:COVERING )?INDEX bag_notes_user_bag/);
        expect(plan, `${phase}: inNotes`).not.toMatch(/\bbag_notes_user\b/);
      }

      for (const stmt of updateTagDeletes) {
        const plan = await explainPlan(d1.db, stmt);
        expect(plan, `${phase}: updateBagForAction tag delete`).toMatch(
          /SEARCH bag_tags USING (?:COVERING )?INDEX bag_tags_user_bag/,
        );
        expect(plan, `${phase}: updateBagForAction tag delete`).toMatch(
          /SEARCH t USING INTEGER PRIMARY KEY \(rowid=\?\)/,
        );
        expect(plan, `${phase}: updateBagForAction tag delete`).not.toMatch(/\bSCAN\b/);
        expect(plan, `${phase}: updateBagForAction tag delete`).not.toMatch(/\bbag_tags_user\b/);
      }

      const archiveNotesPlan = await explainPlan(d1.db, deleteBagArchiveNotes!);
      expect(archiveNotesPlan, `${phase}: deleteBag archive notes`).toMatch(
        /SEARCH n USING (?:COVERING )?INDEX bag_notes_user_bag/,
      );
      expect(archiveNotesPlan, `${phase}: deleteBag archive notes`).not.toMatch(/\bbag_notes_user\b/);

      const deleteTagsPlan = await explainPlan(d1.db, deleteBagTags!);
      expect(deleteTagsPlan, `${phase}: deleteBag bag_tags`).toMatch(
        /SEARCH bag_tags USING (?:COVERING )?INDEX bag_tags_user_bag/,
      );
      expect(deleteTagsPlan, `${phase}: deleteBag bag_tags`).not.toMatch(/\bbag_tags_user\b/);

      const deleteNotesPlan = await explainPlan(d1.db, deleteBagNotes!);
      expect(deleteNotesPlan, `${phase}: deleteBag bag_notes`).toMatch(
        /SEARCH bag_notes USING (?:COVERING )?INDEX bag_notes_user_bag/,
      );
      expect(deleteNotesPlan, `${phase}: deleteBag bag_notes`).not.toMatch(/\bbag_notes_user\b/);

      const listNotesPlan = await explainPlan(d1.db, listNotesQuery!);
      expect(listNotesPlan, `${phase}: listNotes`).toMatch(
        /SEARCH bag_notes USING (?:COVERING )?INDEX bag_notes_user_bag/,
      );
      expect(listNotesPlan, `${phase}: listNotes`).not.toMatch(/\bbag_notes_user\b/);
    };

    await assertPlans("before ANALYZE");
    await d1.db.prepare("ANALYZE").run();
    await assertPlans("after ANALYZE");
  });
});
