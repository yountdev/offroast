// Works out how to clean a restored database before it goes live, and prints SQL for you to review and run.
// It only reads files. The steps are in docs/restore.md.
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { OWNED, PURGED_DAYS, purgedKey } from "../../src/lib/auth/purged.ts";
import { reorderDump } from "./reorder-dump.mjs";

const USAGE = `Usage: node scripts/restore/scrub.mjs restored.sql --purged LIST (--before before.sql | --no-before) [--delete 12,34] [--photos DIR] > scrub.sql

  restored.sql   an export of the restored database, after its migrations ran
  --purged       the purge list: a folder of its files, or a saved listing of ledger/purged/
  --before       an export of the live database from just before the restore
  --no-before    there isn't one, because it can't be read
  --delete       ids of restored accounts to delete as well, when they aren't on the purge list
  --photos       unpacked off-site photos. Deletes the ones the cleaned database doesn't use`;

const DAY = 86_400_000;
const GRACE_DAYS = 7;

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const text = (value) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);

export function loadDump(sql) {
  const db = new DatabaseSync(":memory:");
  db.exec(reorderDump(sql));
  return db;
}

/** Reads the hashes from file names, or from any listing that has them. */
export function readPurged(path) {
  if (statSync(path).isDirectory()) return new Set(readdirSync(path, { recursive: true }).flatMap((name) => /(?:^|\/)([0-9a-f]{64})$/.exec(name)?.[1] ?? []));
  const listing = readFileSync(path, "utf8");
  if (/"is_truncated"\s*:\s*true/.test(listing)) throw new Error("The purge list is cut off. List it again with more per page.");
  const hashes = new Set(listing.match(/\b[0-9a-f]{64}\b/g));
  // An error message saved by mistake would otherwise pass for an empty list.
  if (!hashes.size && !/^\s*\[\s*\]\s*$/m.test(listing)) throw new Error("That isn't a purge list. An empty one is [].");
  return hashes;
}

const accounts = async (db) => {
  const rows = db.prepare("SELECT id, email, webauthn_user_id, verified_at, deleting_at FROM users WHERE id > 0 ORDER BY id").all();
  return new Map(await Promise.all(rows.map(async (row) => [hex(row.webauthn_user_id), { ...row, hash: (await purgedKey(row.webauthn_user_id)).split("/").at(-1) }])));
};

const passkeyIds = (db, userId) => db.prepare("SELECT id FROM passkeys WHERE user_id = ?").all(userId).map((row) => row.id);

/**
 * @param {DatabaseSync} restored
 * @param {{ before?: DatabaseSync | null, purged: Set<string>, alsoDelete?: number[], now?: number }} options
 * @returns {Promise<{ sql: string, report: string[] }>} The report has ids and counts only, never an address.
 */
export async function planScrub(restored, { before = null, purged, alsoDelete = [], now = Date.now() }) {
  const tables = new Set(restored.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
  const absent = ["users", "passkeys", "sessions", "devices", "login_tokens", "auth_challenges", ...OWNED].filter((table) => !tables.has(table));
  if (absent.length) throw new Error(`The restored database is missing ${absent.join(", ")}. Deploy first, so its migrations run, then export it again.`);

  const current = await accounts(restored);
  const then = before && (await accounts(before));
  const unknown = alsoDelete.filter((id) => ![...current.values()].some((user) => user.id === id));
  if (unknown.length) throw new Error(`No restored account has the id ${unknown.join(", ")}`);

  const sql = [];
  const report = [];
  const ids = (list) => (list.length ? `${list.length} (account ${list.join(", ")})` : "0");

  // Rows are found by the account's random id, which is never reused.
  const owner = (key) => `(SELECT id FROM users WHERE webauthn_user_id = X'${key}')`;

  for (const table of ["devices", "sessions", "login_tokens", "auth_challenges"]) {
    report.push(`Clear ${table}: ${restored.prepare(`SELECT count(*) AS n FROM ${table}`).get().n} rows`);
    sql.push(`DELETE FROM ${table};`);
  }

  const doomed = [...current].filter(([, user]) => purged.has(user.hash) || alsoDelete.includes(user.id));
  const onList = doomed.filter(([, user]) => purged.has(user.hash)).map(([, user]) => user.id);
  report.push(`Delete accounts on the purge list: ${ids(onList)}`);
  if (alsoDelete.length) report.push(`Delete accounts you chose: ${ids(alsoDelete)}`);
  for (const [key] of doomed) {
    for (const table of OWNED) sql.push(`DELETE FROM ${table} WHERE user_id = ${owner(key)};`);
    sql.push(`DELETE FROM users WHERE webauthn_user_id = X'${key}';`);
    current.delete(key);
  }

  if (then) {
    const both = [...current].filter(([key]) => then.has(key)).map(([key, user]) => ({ key, user, live: then.get(key) }));

    const moved = both.filter(({ user, live }) => user.email !== live.email);
    report.push(`Carry over a changed email: ${ids(moved.map(({ user }) => user.id))}`);
    // Two accounts can have swapped addresses, so clear them all before setting any.
    for (const { key, user } of moved) sql.push(`UPDATE users SET email = 'restoring-${user.id}' WHERE webauthn_user_id = X'${key}';`);
    for (const { key, live } of moved) sql.push(`UPDATE users SET email = ${text(live.email)}, verified_at = ${text(live.verified_at)} WHERE webauthn_user_id = X'${key}';`);

    const removed = both.flatMap(({ user, live }) => {
      const kept = new Set(passkeyIds(before, live.id));
      return passkeyIds(restored, user.id).filter((id) => !kept.has(id)).map((id) => ({ id, user }));
    });
    report.push(`Remove passkeys that were removed since the backup: ${removed.length}${removed.length ? ` (account ${[...new Set(removed.map(({ user }) => user.id))].join(", ")})` : ""}`);
    for (const { id } of removed) sql.push(`DELETE FROM passkeys WHERE id = ${text(id)};`);

    const closing = both.filter(({ user, live }) => user.deleting_at !== live.deleting_at);
    report.push(`Carry over a deletion that was asked for: ${ids(closing.filter(({ live }) => live.deleting_at).map(({ user }) => user.id))}`);
    report.push(`Carry over a deletion that was canceled: ${ids(closing.filter(({ live }) => !live.deleting_at).map(({ user }) => user.id))}`);
    for (const { key, live } of closing) sql.push(`UPDATE users SET deleting_at = ${text(live.deleting_at)} WHERE webauthn_user_id = X'${key}';`);

    const missing = [...current].filter(([key]) => !then.has(key)).map(([, user]) => user.id);
    if (missing.length) {
      report.push(
        `CHECK: not in the database from before the restore, and not on the purge list: ${ids(missing)}`,
        "  They were purged before the list existed, or lost in the failure. To delete them, run this again with --delete and their ids.",
      );
    }
    const lost = [...then].filter(([key, live]) => !current.has(key) && !purged.has(live.hash) && !doomed.some(([k]) => k === key)).length;
    if (lost) report.push(`TELL THEM: ${lost} accounts were created after the backup, so they aren't in it. They need to sign up again.`);

    const system = (db) => new Map(db.prepare("SELECT key, value FROM settings WHERE user_id = 0").all().map((row) => [row.key, row.value]));
    const [old, live] = [system(restored), system(before)];
    for (const key of new Set([...old.keys(), ...live.keys()])) {
      if (old.get(key) !== live.get(key)) report.push(`CHECK: the app setting ${key} is ${old.get(key) ?? "not set"}. It was ${live.get(key) ?? "not set"} before the restore.`);
    }
    const uses = before.prepare("SELECT code_hash, uses FROM invites").all();
    const spent = uses.filter((invite) => restored.prepare("SELECT 1 FROM invites WHERE code_hash = ? AND uses < ?").get(invite.code_hash, invite.uses));
    report.push(`Mark invites as used again: ${spent.length}`);
    for (const invite of spent) sql.push(`UPDATE invites SET uses = ${invite.uses} WHERE code_hash = ${text(invite.code_hash)};`);
  } else {
    // Any of these could have been canceled since the backup, and deleting can't be undone.
    const closing = [...current].filter(([, user]) => user.deleting_at);
    const until = new Date(now + GRACE_DAYS * DAY).toISOString();
    report.push(`Give accounts waiting to be deleted ${GRACE_DAYS} more days: ${ids(closing.map(([, user]) => user.id))}`);
    for (const [key] of closing) sql.push(`UPDATE users SET deleting_at = ${text(until)} WHERE webauthn_user_id = X'${key}';`);
    report.push(
      "TELL PEOPLE: these may be out of date, because the database from before the restore can't be read:",
      "  Email addresses. Someone who lost an old mailbox could have it work again.",
      "  Passkeys. One removed since the backup works again, for example on a lost phone.",
      "  Account deletions asked for or canceled since the backup.",
      "  Accounts created since the backup are gone.",
      "CHECK: signup_mode, service_mode and invites are as they were at the time of the backup.",
    );
  }
  report.push("TELL PEOPLE: bags deleted since the backup are back, and anything added or changed since then is gone.");

  const newest = restored.prepare("SELECT max(at) AS at FROM (SELECT max(created_at) AS at FROM security_events UNION ALL SELECT max(updated_at) FROM bags UNION ALL SELECT max(created_at) FROM users)").get().at;
  report.push(`Newest data in the backup: ${newest ?? "none"}`);
  if (newest && Date.parse(newest) < now - PURGED_DAYS * DAY) report.push(`CHECK: that's over ${PURGED_DAYS} days ago, and the purge list only goes back that far.`);

  return { sql: sql.join("\n") + "\n", report };
}

/** Runs the plan on the local copy, so a problem shows up here and not on the real database. */
export async function applyScrub(db, sql, purged) {
  db.exec("PRAGMA foreign_keys = ON; PRAGMA defer_foreign_keys = OFF");
  try {
    db.exec(`BEGIN;\n${sql}COMMIT;`);
  } catch (error) {
    if (/UNIQUE constraint failed: users\.email/.test(error.message)) {
      throw new Error("An address that needs carrying over belongs to another restored account, probably one of those under CHECK. Decide on that account first.");
    }
    throw error;
  }
  if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("The cleaned copy has rows that point to missing ones");
  for (const table of ["devices", "sessions", "login_tokens", "auth_challenges"]) {
    if (db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n) throw new Error(`${table} isn't empty`);
  }
  if ([...(await accounts(db)).values()].some((user) => purged.has(user.hash))) throw new Error("An account on the purge list is still there");
}

/** Photos in the folder that no bag uses, such as a purged account's. */
export function unusedPhotos(db, dir) {
  const used = new Set(db.prepare("SELECT image_key FROM bags WHERE image_key IS NOT NULL UNION SELECT image_key FROM deleted_bags WHERE image_key IS NOT NULL").all().map((row) => row.image_key));
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .filter((key) => /^(?:users|images)\//.test(key) && !used.has(key));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { purged: { type: "string" }, before: { type: "string" }, "no-before": { type: "boolean" }, delete: { type: "string" }, photos: { type: "string" } },
  });
  if (positionals.length !== 1 || !values.purged || Boolean(values.before) === Boolean(values["no-before"])) throw new Error(USAGE);
  const alsoDelete = (values.delete?.split(",") ?? []).map(Number);
  if (alsoDelete.some((id) => !Number.isInteger(id) || id < 1)) throw new Error("--delete takes account ids, such as 12,34");

  const purged = readPurged(values.purged);
  const restored = loadDump(readFileSync(positionals[0], "utf8"));
  const before = values.before ? loadDump(readFileSync(values.before, "utf8")) : null;
  const { sql, report } = await planScrub(restored, { before, purged, alsoDelete });
  console.error([`Purge list: ${purged.size} accounts${purged.size ? "" : ". CHECK: make sure it's really empty."}`, ...report].join("\n"));
  await applyScrub(restored, sql, purged);
  if (values.photos) {
    const unused = unusedPhotos(restored, values.photos);
    for (const key of unused) rmSync(join(values.photos, key));
    console.error(`Deleted photos no bag uses from ${values.photos}: ${unused.length}`);
  }
  process.stdout.write(sql);
  console.error("\nThis worked on a local copy. Nothing has changed in Cloudflare. Read the SQL, then run it on the restored database.");
  console.error("Reminder: these files hold members' data. Keep them in ~/offroast-exports and delete them before you finish.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
