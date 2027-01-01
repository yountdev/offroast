import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { beforeAll, expect, test } from "vitest";
import { applyScrub, loadDump, planScrub, readPurged, unusedPhotos } from "../scripts/restore/scrub.mjs";
import { readRemovals } from "../scripts/restore/removals.mjs";
import { purgedKey } from "../src/lib/auth/purged";

const NOW = Date.parse("2027-01-20T12:00:00Z");
const BACKUP = "2027-01-15T07:30:00.000Z";
const LATER = "2027-01-27T12:00:00.000Z";
let migrations: string;
beforeAll(async () => {
  const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
  migrations = (await Promise.all(files.map((f) => readFile(`migrations/${f}`, "utf8")))).join("\n");
});

const bytes = (id: string) => Buffer.from(id.padEnd(32, "."));
const hash = async (id: string) => (await purgedKey(new Uint8Array(bytes(id)))).split("/").at(-1)!;
const list = async (...ids: string[]) => new Set(await Promise.all(ids.map(hash)));

/** Each account gets a bag with a photo, a tag, a setting, a session with a device, and a passkey. */
function database(
  people: { id: number; key: string; email?: string; verified?: string; deleting?: string; passkeys?: string[] }[],
) {
  const db = new DatabaseSync(":memory:");
  db.exec(migrations);
  db.exec("PRAGMA foreign_keys = ON; DELETE FROM settings; DELETE FROM tombstones; DELETE FROM users WHERE id = 1");
  const run = (sql: string, ...values: (string | number | Buffer | null)[]) => db.prepare(sql).run(...values);
  for (const {
    id,
    key,
    email = `${key}@example.com`,
    verified = BACKUP,
    deleting = null,
    passkeys = [`${key}-phone`],
  } of people) {
    run(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (?, ?, ?, ?, ?, ?)",
      id,
      email,
      bytes(key),
      BACKUP,
      verified,
      deleting,
    );
    run("INSERT INTO roasters (id, user_id, name) VALUES (?, ?, 'It''s; Sey')", id, id);
    run("INSERT INTO tags (id, user_id, kind, name) VALUES (?, ?, 'tasting_note', 'Plum')", id, id);
    run(
      "INSERT INTO bags (id, user_id, name, roaster_id, image_key, created_at, updated_at) VALUES (?, ?, 'Bag', ?, ?, ?, ?)",
      id,
      id,
      id,
      `users/${id}/images/bags/${id}-${key}.jpg`,
      BACKUP,
      BACKUP,
    );
    run("INSERT INTO bag_tags (bag_id, tag_id, user_id) VALUES (?, ?, ?)", id, id, id);
    run("INSERT INTO bag_notes (user_id, bag_id, body) VALUES (?, ?, 'Juicy')", id, id);
    run("INSERT INTO deleted_bags (id, user_id, bag_id, bag, deleted_at) VALUES (?, ?, 900, '{}', ?)", id, id, BACKUP);
    run(
      "INSERT INTO deleted_notes (user_id, deleted_bag_id, body, created_at) VALUES (?, ?, 'Gone', ?)",
      id,
      id,
      BACKUP,
    );
    run("INSERT INTO settings (user_id, key, value) VALUES (?, 'weekly_grams', '250')", id);
    run(
      "INSERT INTO sessions (id_hash, method, created_at, expires_at, user_id) VALUES (?, 'email', ?, ?, ?)",
      `s-${key}`,
      BACKUP,
      LATER,
      id,
    );
    run(
      "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
      `d-${key}`,
      `s-${key}`,
      BACKUP,
      BACKUP,
    );
    run(
      "INSERT INTO login_tokens (token_hash, created_at, expires_at, email) VALUES (?, ?, ?, ?)",
      `t-${key}`,
      BACKUP,
      LATER,
      email,
    );
    run("INSERT INTO security_events (user_id, kind, created_at) VALUES (?, 'signin_email', ?)", id, BACKUP);
    for (const passkey of passkeys)
      run(
        "INSERT INTO passkeys (id, public_key, name, created_at, user_id) VALUES (?, X'01', 'Phone', ?, ?)",
        passkey,
        BACKUP,
        id,
      );
  }
  return db;
}

type Row = Record<string, unknown>;
const all = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((row) => ({ ...row })) as Row[];
const emails = (db: DatabaseSync) =>
  Object.fromEntries(all(db, "SELECT id, email FROM users WHERE id > 0").map((r) => [r.id, r.email]));
const owned = (db: DatabaseSync, id: number) =>
  [
    "bags",
    "bag_tags",
    "bag_notes",
    "deleted_bags",
    "deleted_notes",
    "tags",
    "roasters",
    "settings",
    "tombstones",
    "security_events",
    "passkeys",
    "users",
  ].map((t) => all(db, `SELECT count(*) AS n FROM ${t} WHERE ${t === "users" ? "id" : "user_id"} = ${id}`)[0]!.n);

async function scrub(restored: DatabaseSync, options: Omit<Parameters<typeof planScrub>[1], "now">) {
  const plan = await planScrub(restored, { ...options, now: NOW });
  await applyScrub(restored, plan);
  return { ...plan, text: plan.report.join("\n") };
}

test("signs everyone out and deletes purged accounts, and nobody else's data", async () => {
  const people = [
    { id: 1, key: "owner" },
    { id: 2, key: "gone" },
    { id: 3, key: "stays" },
  ];
  const restored = database(people);
  const untouched = [owned(restored, 1), owned(restored, 3)];
  const { text } = await scrub(restored, {
    before: database([people[0]!, people[2]!]),
    purged: await list("gone", "someone-else"),
  });
  for (const table of ["sessions", "devices", "login_tokens", "auth_challenges"])
    expect(all(restored, `SELECT * FROM ${table}`)).toEqual([]);
  expect(owned(restored, 2).every((n) => n === 0)).toBe(true);
  expect([owned(restored, 1), owned(restored, 3)]).toEqual(untouched);
  expect(text).toContain("Delete accounts on the purge list: 1 (account 2)");
  expect(text).not.toContain("CHECK");
});

test("a new account that reused a purged one's id isn't mistaken for it", async () => {
  const restored = database([{ id: 2, key: "new" }]);
  const { text } = await scrub(restored, { before: database([{ id: 2, key: "new" }]), purged: await list("old") });
  expect(emails(restored)).toEqual({ 2: "new@example.com" });
  expect(text).toContain("Delete accounts on the purge list: 0");
});

test("an old email address stops working, even when two accounts swapped", async () => {
  const restored = database([
    { id: 1, key: "a" },
    { id: 2, key: "b" },
    { id: 3, key: "c" },
  ]);
  const before = database([
    { id: 1, key: "a", email: "b@example.com" },
    { id: 2, key: "b", email: "a@example.com" },
    { id: 3, key: "c", email: "o'c@example.com", verified: LATER },
  ]);
  const { text } = await scrub(restored, { before, purged: new Set() });
  expect(emails(restored)).toEqual({ 1: "b@example.com", 2: "a@example.com", 3: "o'c@example.com" });
  expect(all(restored, "SELECT verified_at FROM users WHERE id = 3")).toEqual([{ verified_at: LATER }]);
  expect(text).not.toContain("@");
});

test("removed passkeys and changed deletion dates carry over", async () => {
  const restored = database([
    { id: 1, key: "a", passkeys: ["a-phone", "a-lost"] },
    { id: 2, key: "asked" },
    { id: 3, key: "canceled", deleting: BACKUP },
  ]);
  const before = database([
    { id: 1, key: "a", passkeys: ["a-phone", "a-new"] },
    { id: 2, key: "asked", deleting: LATER },
    { id: 3, key: "canceled" },
  ]);
  await scrub(restored, { before, purged: new Set() });
  expect(all(restored, "SELECT id FROM passkeys WHERE user_id = 1")).toEqual([{ id: "a-phone" }]);
  expect(all(restored, "SELECT id, deleting_at FROM users WHERE id > 0")).toEqual([
    { id: 1, deleting_at: null },
    { id: 2, deleting_at: LATER },
    { id: 3, deleting_at: null },
  ]);
});

test("an account missing from the live database is only deleted when asked", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "missing" },
  ];
  const before = database([people[0]!]);
  const kept = database(people);
  expect((await scrub(kept, { before, purged: new Set() })).text).toContain(
    "CHECK: not in the database from before the restore, and not on the purge list: 1 (account 2)",
  );
  expect(Object.keys(emails(kept))).toEqual(["1", "2"]);

  const deleted = database(people);
  await scrub(deleted, { before, purged: new Set(), alsoDelete: [2] });
  expect(Object.keys(emails(deleted))).toEqual(["1"]);
  await expect(planScrub(database(people), { before, purged: new Set(), alsoDelete: [9] })).rejects.toThrow(
    "No restored account",
  );
});

test("an address held by an account nobody decided on stops the script", async () => {
  const restored = database([
    { id: 1, key: "a" },
    { id: 2, key: "missing", email: "wanted@example.com" },
  ]);
  const before = database([{ id: 1, key: "a", email: "wanted@example.com" }]);
  await expect(scrub(restored, { before, purged: new Set() })).rejects.toThrow("Decide on that account first");
});

test("reports later sign-ups, app settings and spent invites", async () => {
  const restored = database([{ id: 1, key: "a" }]);
  const before = database([
    { id: 1, key: "a" },
    { id: 2, key: "later" },
  ]);
  const invite = (db: DatabaseSync, uses: number) =>
    db.exec(`INSERT INTO invites (code_hash, uses, created_at) VALUES ('h', ${uses}, '')`);
  invite(restored, 0);
  invite(before, 1);
  restored.exec("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')");
  before.exec(
    "INSERT INTO settings (user_id, key, value) VALUES (0, 'failed_signins:2027-01-01T09', '4'), (0, 'alert_sent:email_use', '')",
  );
  const { text } = await scrub(restored, { before, purged: new Set() });
  expect(text).toContain("accounts created after the backup aren't in it: 1 (account 2)");
  expect(text).toContain("signup_mode is open. It was not set");
  expect(text).not.toMatch(/failed_signins|alert_sent/);
  expect(all(restored, "SELECT uses FROM invites")).toEqual([{ uses: 1 }]);
});

test("without the live database, nobody is purged early and the unknowns are listed", async () => {
  const restored = database([
    { id: 1, key: "a" },
    { id: 2, key: "closing", deleting: BACKUP },
    { id: 3, key: "gone", deleting: BACKUP },
  ]);
  const { text } = await scrub(restored, { purged: await list("gone") });
  expect(all(restored, "SELECT id, deleting_at FROM users WHERE id > 0")).toEqual([
    { id: 1, deleting_at: null },
    { id: 2, deleting_at: LATER },
  ]);
  for (const part of ["Email addresses", "Passkeys", "bags deleted since the backup are back"])
    expect(text).toContain(part);
});

test("asks for the missing migrations instead of guessing", async () => {
  const restored = database([]);
  restored.exec("DROP TABLE deleted_notes; DROP TABLE deleted_bags");
  await expect(planScrub(restored, { purged: new Set() })).rejects.toThrow(
    "missing deleted_notes, deleted_bags. Deploy first",
  );
});

/** The same shape as a D1 export. */
function dump(db: DatabaseSync) {
  const schema = all(
    db,
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
  );
  const rows = schema
    .filter((s) => s.type === "table")
    .flatMap(({ name }) => {
      const columns = all(db, `SELECT name FROM pragma_table_info('${name}')`).map((c) => c.name);
      return all(db, `SELECT ${columns.map((c) => `quote("${c}")`).join(" || ',' || ")} AS v FROM "${name}"`).map(
        ({ v }) => `INSERT INTO "${name}" (${columns.map((c) => `"${c}"`).join(",")}) VALUES(${v});`,
      );
    });
  const of = (table: boolean) => schema.filter((s) => (s.type === "table") === table).map((s) => `${s.sql};`);
  return ["PRAGMA defer_foreign_keys=TRUE;", ...of(true), ...rows, ...of(false)].join("\n");
}

test("the command prints SQL that works on the restored database, and only touches the photos folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scrub-"));
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, ["scripts/restore/scrub.mjs", ...args]);
  try {
    const at = (name: string) => join(dir, name);
    const restored = dump(
      database([
        { id: 1, key: "a" },
        { id: 2, key: "gone" },
      ]),
    );
    await writeFile(at("restored.sql"), restored);
    await writeFile(at("before.sql"), dump(database([{ id: 1, key: "a", email: "new@example.com" }])));
    await writeFile(at("list.json"), JSON.stringify([{ key: `ledger/purged/${await hash("gone")}` }], null, 2));
    for (const [id, key] of [
      [1, "a"],
      [2, "gone"],
    ]) {
      await mkdir(at(`photos/users/${id}/images/bags`), { recursive: true });
      await writeFile(at(`photos/users/${id}/images/bags/${id}-${key}.jpg`), "x");
    }
    await mkdir(at("photos/ledger/purged"), { recursive: true });
    await writeFile(at(`photos/ledger/purged/${await hash("gone")}`), "2027-01-18");

    const { stdout, stderr } = await cli(at("restored.sql"), "--before", at("before.sql"), "--purged", at("list.json"));
    const cleaned = loadDump(restored);
    cleaned.exec(`PRAGMA foreign_keys = ON; ${stdout}`);
    expect(emails(cleaned)).toEqual({ 1: "new@example.com" });
    expect(stderr).toContain("Purge list: 1 accounts");
    expect(stderr).toContain("~/offroast-exports");
    expect(stderr).not.toContain("@example.com");
    expect(await readFile(at("restored.sql"), "utf8")).toBe(restored);
    expect(unusedPhotos(cleaned, at("photos"))).toEqual(["users/2/images/bags/2-gone.jpg"]);

    await cli(at("restored.sql"), "--no-before", "--purged", at("photos/ledger/purged"), "--photos", at("photos"));
    expect(unusedPhotos(cleaned, at("photos"))).toHaveLength(1);
    await cli(
      at("restored.sql"),
      "--no-before",
      "--purged",
      at("photos/ledger/purged"),
      "--photos",
      at("photos"),
      "--delete-photos",
    );
    expect(unusedPhotos(cleaned, at("photos"))).toEqual([]);
    expect(await readdir(at("photos/users/1/images/bags"))).toEqual(["1-a.jpg"]);
    expect(await readdir(at("photos/ledger/purged"))).toHaveLength(1);

    await expect(cli(at("restored.sql"), "--purged", at("list.json"))).rejects.toThrow("Usage");
    await expect(cli(at("restored.sql"), "--no-before")).rejects.toThrow("Usage");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function folder(files: Record<string, string>, use: (dir: string) => Promise<void> | void) {
  const dir = await mkdtemp(join(tmpdir(), "scrub-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(dir, name, ".."), { recursive: true });
      await writeFile(join(dir, name), text);
    }
    await use(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("only a whole purge list is accepted", async () => {
  const h = "a".repeat(64);
  const entry = { key: `ledger/purged/${h}` };
  const pretty = JSON.stringify([entry, { key: `ledger/purged/${"b".repeat(64)}` }], null, 2);
  await folder(
    {
      whole: pretty,
      info: `result_info: {"is_truncated":"false"}\n${pretty}`,
      hashes: `${h}\n`,
      empty: "[]\n",
      cut: `result_info: {"cursor":"x","is_truncated":true,"per_page":1}\n${pretty}`,
      cutLocal: `result_info: {"is_truncated":"true"}\n${pretty}`,
      half: pretty.slice(0, -10),
      full: JSON.stringify(Array(1000).fill(entry)),
      other: '[{"key":"nightly/x.json"}]',
      error: "Authentication error [code: 10000]",
      blank: "",
      "nothing/photo.jpg": "",
      [`list/${h}`]: "",
    },
    (dir) => {
      const read = (name: string) => readPurged(join(dir, name));
      for (const name of ["whole", "info"]) expect(read(name).size).toBe(2);
      for (const name of ["hashes", "list"]) expect([...read(name)]).toEqual([h]);
      expect(read("empty").size).toBe(0);
      expect(readPurged("none").size).toBe(0);
      for (const name of ["cut", "cutLocal"]) expect(() => read(name)).toThrow("cut off");
      for (const name of ["half", "error", "blank"]) expect(() => read(name)).toThrow("isn't a whole purge list");
      expect(() => read("full")).toThrow("may be cut off");
      expect(() => read("other")).toThrow("Not a purge list entry");
      expect(() => read("nothing")).toThrow("no purge list entries");
      expect(() => read("missing")).toThrow("--purged none");
    },
  );
});

test("only an unpacked photos folder is accepted", async () => {
  const db = database([{ id: 1, key: "a" }]);
  const mine = "users/1/images/bags/1-a.jpg";
  await folder({ [mine]: "", "images/bags/9-old.png": "", "users/1/notes.txt": "", "ledger/purged/x": "" }, (dir) =>
    expect(unusedPhotos(db, dir)).toEqual(["images/bags/9-old.png"]),
  );
  await folder({ [`photos/${mine}`]: "" }, (dir) =>
    expect(() => unusedPhotos(db, dir)).toThrow("isn't the unpacked photos folder"),
  );
  await folder({ [mine]: "", "package.json": "" }, (dir) =>
    expect(() => unusedPhotos(db, dir)).toThrow("package.json"),
  );
  await folder({ "images/logo.png": "", "users/list.ts": "" }, (dir) =>
    expect(() => unusedPhotos(db, dir)).toThrow("no photos from the app"),
  );
});

test("names the photos to delete, and the accounts to add to the purge list", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "listed" },
    { id: 3, key: "chosen" },
  ];
  const restored = database(people);
  restored.exec("UPDATE bags SET image_key = 'images/bags/2-old.jpg' WHERE id = 2");
  const { report } = await scrub(restored, {
    before: database([people[0]!]),
    purged: await list("listed"),
    alsoDelete: [3],
  });
  for (const line of ["  users/2/", "  images/bags/2-old.jpg", "  users/3/", `  ledger/purged/${await hash("chosen")}`])
    expect(report).toContain(line);
  expect(report).not.toContain(`  ledger/purged/${await hash("listed")}`);
  expect(report).not.toContain("  users/1/");
});

test("flags deleting an account that was still active", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "active" },
    { id: 3, key: "chosen" },
  ];
  const late = [people[0]!, people[1]!, { ...people[2]!, deleting: BACKUP }];
  const { text } = await scrub(database(people), {
    before: database(late),
    purged: await list("active"),
    alsoDelete: [3],
  });
  expect(text).toContain("CHECK: about to delete accounts that were still active before the restore: 1 (account 2)");
});

test("flags a live database that looks damaged, but not a few normal changes", async () => {
  const people = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, key: `p${i}` }));
  const damaged = await scrub(database(people), {
    before: database(people.map((p) => ({ ...p, email: `x${p.id}@example.com`, passkeys: [], deleting: LATER }))),
    purged: new Set(),
  });
  for (const what of ["the email changes", "passkeys are removed", "the deletion date changes"])
    expect(damaged.text).toContain(`CHECK: ${what} for 8 of 8 accounts`);
  const normal = await scrub(database(people), {
    before: database(
      people.map((p) => (p.id === 1 ? { ...p, email: "x@example.com", passkeys: [], deleting: LATER } : p)),
    ),
    purged: new Set(),
  });
  expect(normal.text).not.toContain("CHECK");
});

test.each([true, false])("a second run finds nothing left (live database readable: %s)", async (readable) => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "closing", deleting: BACKUP },
    { id: 3, key: "gone" },
  ];
  const restored = database(people);
  const options = {
    before: readable ? database([{ id: 1, key: "a", email: "new@example.com" }, people[1]!]) : null,
    purged: await list("gone"),
  };
  await scrub(restored, options);
  const again = await scrub(restored, options);
  expect(again.sql.trim().split("\n")).toEqual(
    ["devices", "sessions", "login_tokens", "auth_challenges"].map((t) => `DELETE FROM ${t};`),
  );
});

test("the trial run refuses a copy that isn't clean", async () => {
  const purged = await list("gone");
  const clear = "DELETE FROM devices; DELETE FROM sessions; DELETE FROM login_tokens; DELETE FROM auth_challenges;\n";
  await expect(applyScrub(database([{ id: 2, key: "gone" }]), { sql: clear, gone: purged })).rejects.toThrow(
    "purge list or removal list is still there",
  );
  await expect(applyScrub(database([{ id: 2, key: "a" }]), { sql: "", gone: purged })).rejects.toThrow(
    "devices isn't empty",
  );
  const broken = database([{ id: 2, key: "a" }]);
  broken.exec("PRAGMA foreign_keys = OFF; UPDATE bags SET order_id = 99");
  await expect(applyScrub(broken, { sql: clear, gone: purged })).rejects.toThrow("point to missing ones");

  // An account that's only on the removal list counts too.
  const plan = await planScrub(database([{ id: 2, key: "gone" }]), {
    purged: new Set(),
    removals: await removals(["gone"], {}),
    now: NOW,
  });
  await expect(applyScrub(database([{ id: 2, key: "gone" }]), { ...plan, sql: clear })).rejects.toThrow(
    "removal list is still there",
  );
});

test("warns when the backup is older than the purge list goes back", async () => {
  const text = async (now: number) =>
    (await planScrub(database([{ id: 1, key: "a" }]), { purged: new Set(), now })).report.join("\n");
  expect(await text(Date.parse(BACKUP) + 99 * 86_400_000)).not.toContain("over 100 days ago");
  expect(await text(Date.parse(BACKUP) + 101 * 86_400_000)).toContain("over 100 days ago");
});

test("a purged account's id that went to someone new doesn't put their photos on the list", async () => {
  const restored = database([
    { id: 1, key: "a" },
    { id: 5, key: "gone" },
    { id: 6, key: "also-gone" },
  ]);
  const before = database([
    { id: 1, key: "a" },
    { id: 5, key: "new" },
  ]);
  const { report, text } = await scrub(restored, { before, purged: await list("gone", "also-gone") });
  expect(text).toContain("CHECK: someone new had the same id before the restore: 1 (account 5)");
  expect(report).not.toContain("  users/5/");
  expect(report).toContain("  users/5/images/bags/5-gone.jpg");
  expect(text).not.toContain("5-new.jpg");
  expect(report).toContain("  users/6/");
});

test("a photo the live database still uses is never listed", async () => {
  const restored = database([
    { id: 1, key: "a" },
    { id: 5, key: "gone" },
  ]);
  const before = database([
    { id: 1, key: "a" },
    { id: 5, key: "new" },
  ]);
  for (const db of [restored, before]) db.exec("UPDATE bags SET image_key = 'images/bags/5-shared.jpg' WHERE id = 5");
  expect((await scrub(restored, { before, purged: await list("gone") })).text).not.toContain("5-shared.jpg");
});

const MADE = "2027-01-18T07:30:00.000Z";
const days = (n: number, from = MADE) => new Date(Date.parse(from) + n * 86_400_000).toISOString();
/** Reads the list the way the script does. */
async function removals(
  removed: string[],
  waiting: Record<string, string>,
  { made = MADE, accounts = { [BACKUP.slice(0, 10)]: 100 } as Record<string, number> } = {},
) {
  let list: ReturnType<typeof readRemovals>;
  const entries = await Promise.all(Object.entries(waiting).map(async ([key, due]) => ({ id: await hash(key), due })));
  const text = JSON.stringify({
    version: 1,
    made,
    accounts,
    removed: await Promise.all(removed.map(async (key) => ({ id: await hash(key), date: "2027-01-17" }))),
    waiting: entries,
  });
  await folder({ list: text }, (dir) => {
    list = readRemovals(join(dir, "list"));
  });
  return list!;
}
const deleting = (db: DatabaseSync) =>
  Object.fromEntries(all(db, "SELECT id, deleting_at FROM users WHERE id > 0").map((r) => [r.id, r.deleting_at]));

test("the removal list deletes accounts removed since the copy, or already due when it was made", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "removed" },
    { id: 3, key: "due", deleting: days(-0.1) },
    { id: 4, key: "purged" },
  ];
  const restored = database(people);
  const { report, text } = await scrub(restored, {
    purged: await list("purged"),
    purgedDates: new Map([[await hash("purged"), "2026-10-01"]]),
    removals: await removals(["removed", "elsewhere"], { due: days(-0.1) }),
  });
  expect(deleting(restored)).toEqual({ 1: null });
  expect(owned(restored, 2).every((n) => n === 0)).toBe(true);
  expect(text).toContain("Delete accounts on the purge list: 1 (account 4)");
  expect(text).toContain("Delete accounts on the removal list from 2027-01-18: 2 (account 2, 3)");
  // The restored purge list only has the older one.
  for (const key of ["removed", "due"]) expect(report).toContain(`  ledger/purged/${await hash(key)}`);
  expect(report).not.toContain(`  ledger/purged/${await hash("purged")}`);
});

test("accounts still waiting get 7 more days, and only the passed ones are pointed out", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "asked-after-copy" },
    { id: 3, key: "asked-before", deleting: days(1) },
    { id: 4, key: "later" },
  ];
  const restored = database(people);
  const { text } = await scrub(restored, {
    purged: new Set(),
    removals: await removals([], { "asked-after-copy": days(1), "asked-before": days(1), later: days(6) }),
  });
  expect(deleting(restored)).toEqual({ 1: null, 2: LATER, 3: LATER, 4: LATER });
  expect(text).not.toContain("so they canceled");
  expect(text).toContain("their deletion date has passed since the removal list was made: 2 (account 2, 3)");

  const again = await scrub(restored, {
    purged: new Set(),
    removals: await removals([], { "asked-after-copy": days(1), "asked-before": days(1), later: days(6) }),
  });
  expect(again.sql).not.toContain("UPDATE users");
});

test("a deletion that was canceled before the list was made stays canceled", async () => {
  // Asked a day after the list, so it can't be on it.
  const people = [
    { id: 1, key: "canceled", deleting: days(5) },
    { id: 2, key: "asked-after-list", deleting: days(8) },
  ];
  const restored = database(people);
  const { text } = await scrub(restored, { purged: new Set(), removals: await removals([], {}) });
  expect(deleting(restored)).toEqual({ 1: null, 2: LATER > days(8) ? LATER : days(8) });
  expect(text).toMatch(/^CHECK: keeping accounts .* so they canceled: 1 \(account 1\)/m);
});

test("refuses a removal list that's even minutes older than the backup, and won't mix one with before.sql", async () => {
  const old = await removals([], {}, { made: days(-0.001, BACKUP) });
  await expect(scrub(database([{ id: 1, key: "a" }]), { purged: new Set(), removals: old })).rejects.toThrow(
    "older than the backup",
  );
  await scrub(database([{ id: 1, key: "a" }]), {
    purged: new Set(),
    removals: await removals([], {}, { made: days(0.001, BACKUP) }),
  });
  await expect(planScrub(database([]), { before: database([]), purged: new Set(), removals: old })).rejects.toThrow(
    "only one of them",
  );
});

test("the command uses the removal list", async () => {
  const text = JSON.stringify({
    version: 1,
    made: MADE,
    accounts: { "2027-01-15": 1 },
    removed: [{ id: await hash("gone"), date: "2027-01-17" }],
    waiting: [],
  });
  await folder(
    {
      "restored.sql": dump(
        database([
          { id: 1, key: "a" },
          { id: 2, key: "gone" },
        ]),
      ),
      list: text,
    },
    async (dir) => {
      const cli = (...args: string[]) =>
        promisify(execFile)(process.execPath, [
          "scripts/restore/scrub.mjs",
          join(dir, "restored.sql"),
          "--purged",
          "none",
          "--removals",
          join(dir, "list"),
          ...args,
        ]);
      const { stdout, stderr } = await cli("--no-before");
      expect(stdout).toContain("DELETE FROM users");
      expect(stderr).toContain("removal list from 2027-01-18: 1 (account 2)");
      await expect(cli("--before", join(dir, "restored.sql"))).rejects.toThrow("Usage");
    },
  );
});

test("only a whole removal list is accepted", async () => {
  const id = "a".repeat(64);
  const good = {
    version: 1,
    made: MADE,
    accounts: { "2027-01-15": 3 },
    removed: [{ id, date: "2027-01-17" }],
    waiting: [{ id, due: MADE }],
  };
  const bad = {
    cut: JSON.stringify(good).slice(0, -5),
    empty: "",
    nothing: "null",
    version: JSON.stringify({ ...good, version: 2 }),
    made: JSON.stringify({ ...good, made: "yesterday" }),
    noAccounts: JSON.stringify({ ...good, accounts: undefined }),
    fewer: JSON.stringify({ ...good, accounts: { "2027-01-15": -1 } }),
    total: JSON.stringify({ ...good, accounts: 3 }),
    day: JSON.stringify({ ...good, accounts: { soon: 1 } }),
    noRemoved: JSON.stringify({ ...good, removed: undefined }),
    noWaiting: JSON.stringify({ ...good, waiting: undefined }),
    id: JSON.stringify({ ...good, removed: [{ id: "x", date: "2027-01-17" }] }),
    date: JSON.stringify({ ...good, removed: [{ id, date: "soon" }] }),
    waitingId: JSON.stringify({ ...good, waiting: [{ id: "x", due: MADE }] }),
    due: JSON.stringify({ ...good, waiting: [{ id, due: "soon" }] }),
  };
  await folder({ ...bad, good: JSON.stringify(good) }, (dir) => {
    for (const name of Object.keys(bad))
      expect(() => readRemovals(join(dir, name)), name).toThrow(/isn't a (whole )?removal list|can't be read/);
    expect(readRemovals(join(dir, "good"))).toEqual({
      made: MADE,
      accounts: new Map([["2027-01-15", 3]]),
      removed: new Set([id]),
      waiting: new Map(),
    });
  });
});

test("stops at a removal list made after the live database was wiped", async () => {
  const people = [
    { id: 1, key: "a" },
    { id: 2, key: "waiting", deleting: days(1) },
    { id: 3, key: "gone" },
  ];
  const plan = async (count: number, removed: string[] = [], purged: string[] = [], later = 0) =>
    planScrub(database(people), {
      purged: await list(...purged),
      // Dated after the list, so the list doesn't have to include it.
      purgedDates: new Map(await Promise.all(purged.map(async (key) => [await hash(key), "2027-01-18"] as const))),
      removals: await removals(
        removed,
        {},
        { accounts: { ...(count && { "2027-01-15": count }), ...(later && { "2027-01-17": later }) } },
      ),
      now: NOW,
    });
  await expect(plan(0)).rejects.toThrow("at least 3 of the backup's accounts were gone");
  await expect(plan(2)).rejects.toThrow("may have been damaged");
  await plan(3);
  // One fewer is right when it was removed.
  await plan(2, ["gone"]);
  await plan(2, [], ["gone"]);
  // New sign-ups don't make up for lost accounts.
  await expect(plan(1, [], [], 50)).rejects.toThrow("at least 2 of the backup's accounts");
});

test("stops at a removal list that lacks accounts from the backup's purge list", async () => {
  const plan = async (date?: string, removed: string[] = []) =>
    planScrub(database([{ id: 1, key: "a" }]), {
      purged: await list("old"),
      purgedDates: new Map(date ? [[await hash("old"), date]] : []),
      removals: await removals(removed, {}),
      now: NOW,
    });
  await expect(plan("2027-01-10")).rejects.toThrow("missing 1 accounts that are on the backup's purge list");
  await expect(plan()).rejects.toThrow("missing 1 accounts");
  await plan("2027-01-10", ["old"]);
  // Dropped from the list after 100 days, or purged after the list was made that day.
  await plan("2026-10-01");
  await plan("2027-01-18");
});

test("the command reads purge dates from the folder, and flags a list that's days old", async () => {
  const id = await hash("old");
  const at = (time: number) => new Date(time).toISOString();
  const made = at(Date.now() - 3 * 86_400_000);
  const entry = (removed: object[]) => JSON.stringify({ version: 1, made, accounts: {}, removed, waiting: [] });
  const date = at(Date.now() - 9 * 86_400_000).slice(0, 10);
  const files = {
    "restored.sql": dump(database([])),
    lacking: entry([]),
    whole: entry([{ id, date }]),
    [`purged/${id}`]: `${date}\n`,
    [`ancient/${id}`]: "2020-01-01\n",
  };
  await folder(files, async (dir) => {
    const cli = (purged: string, name: string) =>
      promisify(execFile)(process.execPath, [
        "scripts/restore/scrub.mjs",
        join(dir, "restored.sql"),
        "--no-before",
        "--purged",
        join(dir, purged),
        "--removals",
        join(dir, name),
      ]);
    await expect(cli("purged", "lacking")).rejects.toThrow("missing 1 accounts");
    await cli("ancient", "lacking");
    expect((await cli("purged", "whole")).stderr).toContain("CHECK: the removal list is from");
  });
});

test("only flags the list's age after 2 days", async () => {
  const text = async (now: number) =>
    (
      await planScrub(database([{ id: 1, key: "a" }]), { purged: new Set(), removals: await removals([], {}), now })
    ).report.join("\n");
  expect(await text(Date.parse(days(1.9)))).not.toContain("the removal list is from");
  expect(await text(Date.parse(days(2.1)))).toContain("CHECK: the removal list is from 2027-01-18");
});
