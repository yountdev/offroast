import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { beforeAll, expect, test } from "vitest";
import { applyScrub, loadDump, planScrub, unusedPhotos } from "../scripts/restore/scrub.mjs";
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
function database(people: { id: number; key: string; email?: string; deleting?: string; passkeys?: string[] }[]) {
  const db = new DatabaseSync(":memory:");
  db.exec(migrations);
  db.exec("PRAGMA foreign_keys = ON; DELETE FROM settings; DELETE FROM tombstones; DELETE FROM users WHERE id = 1");
  const run = (sql: string, ...values: (string | number | Buffer | null)[]) => db.prepare(sql).run(...values);
  for (const { id, key, email = `${key}@example.com`, deleting = null, passkeys = [`${key}-phone`] } of people) {
    run("INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (?, ?, ?, ?, ?, ?)", id, email, bytes(key), BACKUP, BACKUP, deleting);
    run("INSERT INTO roasters (id, user_id, name) VALUES (?, ?, 'It''s; Sey')", id, id);
    run("INSERT INTO tags (id, user_id, kind, name) VALUES (?, ?, 'tasting_note', 'Plum')", id, id);
    run("INSERT INTO bags (id, user_id, name, roaster_id, image_key, created_at, updated_at) VALUES (?, ?, 'Bag', ?, ?, ?, ?)", id, id, id, `users/${id}/images/bags/${key}.jpg`, BACKUP, BACKUP);
    run("INSERT INTO bag_tags (bag_id, tag_id, user_id) VALUES (?, ?, ?)", id, id, id);
    run("INSERT INTO settings (user_id, key, value) VALUES (?, 'weekly_grams', '250')", id);
    run("INSERT INTO sessions (id_hash, method, created_at, expires_at, user_id) VALUES (?, 'email', ?, ?, ?)", `s-${key}`, BACKUP, LATER, id);
    run("INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)", `d-${key}`, `s-${key}`, BACKUP, BACKUP);
    run("INSERT INTO login_tokens (token_hash, created_at, expires_at, email) VALUES (?, ?, ?, ?)", `t-${key}`, BACKUP, LATER, email);
    run("INSERT INTO security_events (user_id, kind, created_at) VALUES (?, 'signin_email', ?)", id, BACKUP);
    for (const passkey of passkeys) run("INSERT INTO passkeys (id, public_key, name, created_at, user_id) VALUES (?, X'01', 'Phone', ?, ?)", passkey, BACKUP, id);
  }
  return db;
}

type Row = Record<string, unknown>;
const all = (db: DatabaseSync, sql: string) => db.prepare(sql).all().map((row) => ({ ...row })) as Row[];
const emails = (db: DatabaseSync) => Object.fromEntries(all(db, "SELECT id, email FROM users WHERE id > 0").map((r) => [r.id, r.email]));
const owned = (db: DatabaseSync, id: number) =>
  ["bags", "bag_tags", "tags", "roasters", "settings", "tombstones", "security_events", "passkeys", "users"].map((t) => all(db, `SELECT count(*) AS n FROM ${t} WHERE ${t === "users" ? "id" : "user_id"} = ${id}`)[0]!.n);

async function scrub(restored: DatabaseSync, options: Omit<Parameters<typeof planScrub>[1], "now">) {
  const plan = await planScrub(restored, { ...options, now: NOW });
  await applyScrub(restored, plan.sql, options.purged);
  return { ...plan, text: plan.report.join("\n") };
}

test("signs everyone out and deletes purged accounts, and nobody else's data", async () => {
  const people = [{ id: 1, key: "owner" }, { id: 2, key: "gone" }, { id: 3, key: "stays" }];
  const restored = database(people);
  const untouched = [owned(restored, 1), owned(restored, 3)];
  const { text } = await scrub(restored, { before: database([people[0]!, people[2]!]), purged: await list("gone", "someone-else") });
  for (const table of ["sessions", "devices", "login_tokens", "auth_challenges"]) expect(all(restored, `SELECT * FROM ${table}`)).toEqual([]);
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
  const restored = database([{ id: 1, key: "a" }, { id: 2, key: "b" }, { id: 3, key: "c" }]);
  const before = database([{ id: 1, key: "a", email: "b@example.com" }, { id: 2, key: "b", email: "a@example.com" }, { id: 3, key: "c", email: "o'c@example.com" }]);
  const { text } = await scrub(restored, { before, purged: new Set() });
  expect(emails(restored)).toEqual({ 1: "b@example.com", 2: "a@example.com", 3: "o'c@example.com" });
  expect(text).not.toContain("@");
});

test("removed passkeys and changed deletion dates carry over", async () => {
  const restored = database([{ id: 1, key: "a", passkeys: ["a-phone", "a-lost"] }, { id: 2, key: "asked" }, { id: 3, key: "canceled", deleting: BACKUP }]);
  const before = database([{ id: 1, key: "a", passkeys: ["a-phone", "a-new"] }, { id: 2, key: "asked", deleting: LATER }, { id: 3, key: "canceled" }]);
  await scrub(restored, { before, purged: new Set() });
  expect(all(restored, "SELECT id FROM passkeys WHERE user_id = 1")).toEqual([{ id: "a-phone" }]);
  expect(all(restored, "SELECT id, deleting_at FROM users WHERE id > 0")).toEqual([{ id: 1, deleting_at: null }, { id: 2, deleting_at: LATER }, { id: 3, deleting_at: null }]);
});

test("an account missing from the live database is only deleted when asked", async () => {
  const people = [{ id: 1, key: "a" }, { id: 2, key: "missing" }];
  const before = database([people[0]!]);
  const kept = database(people);
  expect((await scrub(kept, { before, purged: new Set() })).text).toContain("CHECK: not in the database from before the restore, and not on the purge list: 1 (account 2)");
  expect(Object.keys(emails(kept))).toEqual(["1", "2"]);

  const deleted = database(people);
  await scrub(deleted, { before, purged: new Set(), alsoDelete: [2] });
  expect(Object.keys(emails(deleted))).toEqual(["1"]);
  await expect(planScrub(database(people), { before, purged: new Set(), alsoDelete: [9] })).rejects.toThrow("No restored account");
});

test("an address held by an account nobody decided on stops the script", async () => {
  const restored = database([{ id: 1, key: "a" }, { id: 2, key: "missing", email: "wanted@example.com" }]);
  const before = database([{ id: 1, key: "a", email: "wanted@example.com" }]);
  await expect(scrub(restored, { before, purged: new Set() })).rejects.toThrow("Decide on that account first");
});

test("reports later sign-ups, app settings and spent invites", async () => {
  const restored = database([{ id: 1, key: "a" }]);
  const before = database([{ id: 1, key: "a" }, { id: 2, key: "later" }]);
  const invite = (db: DatabaseSync, uses: number) => db.exec(`INSERT INTO invites (code_hash, uses, created_at) VALUES ('h', ${uses}, '')`);
  invite(restored, 0);
  invite(before, 1);
  restored.exec("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')");
  const { text } = await scrub(restored, { before, purged: new Set() });
  expect(text).toContain("TELL THEM: 1 accounts were created after the backup");
  expect(text).toContain("signup_mode is open. It was not set");
  expect(all(restored, "SELECT uses FROM invites")).toEqual([{ uses: 1 }]);
});

test("without the live database, nobody is purged early and the unknowns are listed", async () => {
  const restored = database([{ id: 1, key: "a" }, { id: 2, key: "closing", deleting: BACKUP }, { id: 3, key: "gone", deleting: BACKUP }]);
  const { text } = await scrub(restored, { purged: await list("gone") });
  expect(all(restored, "SELECT id, deleting_at FROM users WHERE id > 0")).toEqual([{ id: 1, deleting_at: null }, { id: 2, deleting_at: LATER }]);
  for (const part of ["Email addresses", "Passkeys", "bags deleted since the backup are back"]) expect(text).toContain(part);
});

test("asks for the missing migrations instead of guessing", async () => {
  const restored = database([]);
  restored.exec("DROP TABLE deleted_bags");
  await expect(planScrub(restored, { purged: new Set() })).rejects.toThrow("missing deleted_bags. Deploy first");
});

/** The same shape as `wrangler d1 export`. */
function dump(db: DatabaseSync) {
  const schema = all(db, "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'");
  const rows = schema.filter((s) => s.type === "table").flatMap(({ name }) => {
    const columns = all(db, `SELECT name FROM pragma_table_info('${name}')`).map((c) => c.name);
    return all(db, `SELECT ${columns.map((c) => `quote("${c}")`).join(" || ',' || ")} AS v FROM "${name}"`).map(({ v }) => `INSERT INTO "${name}" (${columns.map((c) => `"${c}"`).join(",")}) VALUES(${v});`);
  });
  const of = (table: boolean) => schema.filter((s) => (s.type === "table") === table).map((s) => `${s.sql};`);
  return ["PRAGMA defer_foreign_keys=TRUE;", ...of(true), ...rows, ...of(false)].join("\n");
}

test("the command prints SQL that works on the restored database, and only touches the photos folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scrub-"));
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, ["scripts/restore/scrub.mjs", ...args]);
  try {
    const at = (name: string) => join(dir, name);
    const restored = dump(database([{ id: 1, key: "a" }, { id: 2, key: "gone" }]));
    await writeFile(at("restored.sql"), restored);
    await writeFile(at("before.sql"), dump(database([{ id: 1, key: "a", email: "new@example.com" }])));
    await writeFile(at("list.json"), JSON.stringify({ result: [{ key: `ledger/purged/${await hash("gone")}` }], result_info: { is_truncated: false } }, null, 2));
    for (const [id, key] of [[1, "a"], [2, "gone"]]) {
      await mkdir(at(`photos/users/${id}/images/bags`), { recursive: true });
      await writeFile(at(`photos/users/${id}/images/bags/${key}.jpg`), "x");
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
    expect(unusedPhotos(cleaned, at("photos"))).toEqual(["users/2/images/bags/gone.jpg"]);

    await cli(at("restored.sql"), "--no-before", "--purged", at("photos/ledger/purged"), "--photos", at("photos"));
    expect(unusedPhotos(cleaned, at("photos"))).toEqual([]);
    expect(await readdir(at("photos/users/1/images/bags"))).toEqual(["a.jpg"]);
    expect(await readdir(at("photos/ledger/purged"))).toHaveLength(1);

    await expect(cli(at("restored.sql"), "--purged", at("list.json"))).rejects.toThrow("Usage");
    await expect(cli(at("restored.sql"), "--no-before")).rejects.toThrow("Usage");
    await writeFile(at("cut.json"), '{"result_info":{"is_truncated": true}}');
    await expect(cli(at("restored.sql"), "--no-before", "--purged", at("cut.json"))).rejects.toThrow("cut off");
    await writeFile(at("error.txt"), "Authentication error [code: 10000]");
    await expect(cli(at("restored.sql"), "--no-before", "--purged", at("error.txt"))).rejects.toThrow("isn't a purge list");
    await writeFile(at("empty.json"), "[]\n");
    expect((await cli(at("restored.sql"), "--no-before", "--purged", at("empty.json"))).stderr).toContain("Purge list: 0 accounts. CHECK");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
