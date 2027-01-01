// Works out how to clean a restored database before it goes live, and prints SQL for you to review and run.
// It never touches Cloudflare. It only changes files with --delete-photos. The steps are in docs/restore.md.
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { OWNED, PURGED_DAYS, PURGED_PREFIX, purgedKey } from "../../src/lib/auth/purged.ts";
import { HASH, readRemovals } from "./removals.mjs";
import { reorderDump } from "./reorder-dump.mjs";

const USAGE = `Usage: node scripts/restore/scrub.mjs restored.sql --purged LIST (--before before.sql | --no-before [--removals removals.json]) [--delete 12,34] [--photos DIR [--delete-photos]] > scrub.sql

  restored.sql   an export of the restored database, after its migrations ran
  --purged       the purge list: a saved listing of ledger/purged/, a folder of its files, or "none" if there isn't one
  --before       an export of the live database from just before the restore
  --no-before    there isn't one, because it can't be read
  --removals     the nightly removal list from Backblaze, for when the Cloudflare account is gone
  --delete       ids of restored accounts to delete as well, when they aren't on the purge list
  --photos       unpacked off-site photos. Lists the ones the cleaned database doesn't use
  --delete-photos  deletes the photos that --photos lists`;

const DAY = 86_400_000;
const GRACE_DAYS = 7;

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const text = (value) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);

export function loadDump(sql) {
  const db = new DatabaseSync(":memory:");
  db.exec(reorderDump(sql));
  return db;
}

const LIST_PAGE = 1000;

/** Refuses anything that isn't clearly a whole list, since a missing entry brings a deleted account back. */
export function readPurged(path) {
  if (path === "none") return new Set();
  const stats = statSync(path, { throwIfNoEntry: false });
  if (!stats)
    throw new Error(
      `${path} doesn't exist. If the off-site copy has no ledger folder, no account had been purged when it was made, so use --purged none.`,
    );
  if (stats.isDirectory()) {
    const names = readdirSync(path).filter((name) => HASH.test(name));
    if (!names.length)
      throw new Error(`${path} has no purge list entries. Point --purged at the ledger/purged folder itself.`);
    return new Set(names);
  }

  const listing = readFileSync(path, "utf8").trim();
  const lines = listing.split(/\s+/);
  if (lines.every((line) => HASH.test(line))) return new Set(lines);
  if (/"is_truncated"\s*:\s*"?true/.test(listing))
    throw new Error("The purge list is cut off. List it again with more per page.");
  let entries;
  try {
    entries = JSON.parse(/^\[[\s\S]*\]$/m.exec(listing)[0]);
  } catch {
    throw new Error("That isn't a whole purge list. An empty one is [].");
  }
  if (entries.length >= LIST_PAGE)
    throw new Error(
      `The purge list has ${entries.length} entries, so it may be cut off. Download the files and use the folder.`,
    );
  return new Set(
    entries.map(({ key }) => {
      if (!key?.startsWith(PURGED_PREFIX) || !HASH.test(key.slice(PURGED_PREFIX.length)))
        throw new Error(`Not a purge list entry: ${key}`);
      return key.slice(PURGED_PREFIX.length);
    }),
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** When each account was purged, from a folder of purge list files. */
export function readPurgedDates(path) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return new Map();
  const names = readdirSync(path).filter((name) => HASH.test(name));
  return new Map(
    names.map((name) => [name, readFileSync(join(path, name), "utf8").trim()]).filter(([, date]) => DATE.test(date)),
  );
}

/**
 * Stops at a list that can't be right, such as one made after the live database was wiped. An empty list would
 * otherwise look like everyone had canceled. The owner can use an earlier list, or go on without one.
 */
function checkRemovals({ made, accounts: listed, removed }, { restored, newest, purged, purgedDates }) {
  const stop = (why) => {
    throw new Error(`${why} Use another night's list, or leave out --removals.`);
  };
  if (newest > made)
    stop(`The removal list is from ${made}, but the backup has data from ${newest}, so it's older than the backup.`);
  // By the day they were created, so new sign-ups can't stand in for lost accounts.
  const expected = new Map();
  for (const user of restored.values()) {
    const day = user.created_at.slice(0, 10);
    if (!removed.has(user.hash) && !purged.has(user.hash)) expected.set(day, (expected.get(day) ?? 0) + 1);
  }
  const lost = [...expected].reduce((sum, [day, n]) => sum + Math.max(0, n - (listed.get(day) ?? 0)), 0);
  if (lost)
    stop(
      `When the removal list was made, at least ${lost} of the backup's accounts were gone without being removed. The live database may have been damaged by then.`,
    );
  // One purged the same day can be newer than the list. An unknown date could be any age.
  const oldest = new Date(Date.parse(made) - PURGED_DAYS * DAY).toISOString();
  const missing = [...purged].filter((hash) => {
    const date = purgedDates.get(hash);
    return !removed.has(hash) && !(date && (date >= made.slice(0, 10) || date < oldest));
  }).length;
  if (missing) stop(`The removal list is missing ${missing} accounts that are on the backup's purge list.`);
}

const accounts = async (db) => {
  const rows = db
    .prepare(
      "SELECT id, email, webauthn_user_id, created_at, verified_at, deleting_at FROM users WHERE id > 0 ORDER BY id",
    )
    .all();
  return new Map(
    await Promise.all(
      rows.map(async (row) => [
        hex(row.webauthn_user_id),
        { ...row, hash: (await purgedKey(row.webauthn_user_id)).split("/").at(-1) },
      ]),
    ),
  );
};

/** Every photo the database uses, or one account's. */
const photoKeys = (db, userId = null) =>
  db
    .prepare(
      "SELECT image_key FROM bags WHERE image_key IS NOT NULL AND (?1 IS NULL OR user_id = ?1) UNION SELECT image_key FROM deleted_bags WHERE image_key IS NOT NULL AND (?1 IS NULL OR user_id = ?1)",
    )
    .all(userId)
    .map((row) => row.image_key);

const passkeyIds = (db, userId) =>
  db
    .prepare("SELECT id FROM passkeys WHERE user_id = ?")
    .all(userId)
    .map((row) => row.id);

/**
 * @param {DatabaseSync} restored
 * @param {{ before?: DatabaseSync | null, purged: Set<string>, purgedDates?: Map<string, string>, removals?: ReturnType<typeof readRemovals> | null, alsoDelete?: number[], now?: number }} options
 * @returns {Promise<{ sql: string, report: string[], gone: Set<string> }>} The report has ids and counts only, never an address. `gone` has every account on either list.
 */
export async function planScrub(
  restored,
  { before = null, purged, purgedDates = new Map(), removals = null, alsoDelete = [], now = Date.now() },
) {
  if (before && removals) throw new Error("before.sql is newer than any removal list, so use only one of them");
  const gone = new Set([...purged, ...(removals?.removed ?? [])]);
  const tables = new Set(
    restored
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name),
  );
  const absent = ["users", "passkeys", "sessions", "devices", "login_tokens", "auth_challenges", ...OWNED].filter(
    (table) => !tables.has(table),
  );
  if (absent.length)
    throw new Error(
      `The restored database is missing ${absent.join(", ")}. Deploy first, so its migrations run, then export it again.`,
    );

  const current = await accounts(restored);
  const then = before && (await accounts(before));
  const newest = restored
    .prepare(
      "SELECT max(at) AS at FROM (SELECT max(created_at) AS at FROM security_events UNION ALL SELECT max(updated_at) FROM bags UNION ALL SELECT max(created_at) FROM bag_notes UNION ALL SELECT max(created_at) FROM users WHERE id > 0)",
    )
    .get().at;
  if (removals) checkRemovals(removals, { restored: current, newest, purged, purgedDates });
  const unknown = alsoDelete.filter((id) => ![...current.values()].some((user) => user.id === id));
  if (unknown.length) throw new Error(`No restored account has the id ${unknown.join(", ")}`);

  const sql = [];
  const report = [];
  const ids = (list) => (list.length ? `${list.length} (account ${list.join(", ")})` : "0");

  const nowIso = new Date(now).toISOString();
  /** A few changes are normal. A lot of them can mean the live database was damaged. */
  const checkShare = (what, count, total) => {
    if (count && (count === total || (count > 1 && count / total >= 0.25))) {
      report.push(
        `CHECK: ${what} for ${count} of ${total} accounts. If that's from the failure, before.sql can't be trusted. Use --no-before.`,
      );
    }
  };

  // Rows are found by the account's random id, which is never reused.
  const owner = (key) => `(SELECT id FROM users WHERE webauthn_user_id = X'${key}')`;

  for (const table of ["devices", "sessions", "login_tokens", "auth_challenges"]) {
    report.push(`Clear ${table}: ${restored.prepare(`SELECT count(*) AS n FROM ${table}`).get().n} rows`);
    sql.push(`DELETE FROM ${table};`);
  }

  const doomed = [...current].filter(([, user]) => gone.has(user.hash) || alsoDelete.includes(user.id));
  const onList = doomed.filter(([, user]) => purged.has(user.hash)).map(([, user]) => user.id);
  report.push(`Delete accounts on the purge list: ${ids(onList)}`);
  if (removals)
    report.push(
      `Delete accounts on the removal list from ${removals.made.slice(0, 10)}: ${ids(doomed.filter(([, user]) => removals.removed.has(user.hash) && !purged.has(user.hash)).map(([, user]) => user.id))}`,
    );
  if (alsoDelete.length) report.push(`Delete accounts you chose: ${ids(alsoDelete)}`);
  const active = then
    ? doomed
        .filter(([key]) => then.has(key) && !(then.get(key).deleting_at <= nowIso && then.get(key).deleting_at))
        .map(([, user]) => user.id)
    : [];
  if (active.length)
    report.push(`CHECK: about to delete accounts that were still active before the restore: ${ids(active)}`);
  if (doomed.length) {
    // An id can go to someone new after a purge, and then the folder holds their photos.
    const holder = new Map(then ? [...then].map(([key, live]) => [live.id, key]) : []);
    const inUse = new Set(before ? photoKeys(before) : []);
    const photos = [];
    const reused = [];
    for (const [key, user] of doomed) {
      const folder = `users/${user.id}/`;
      const taken = holder.has(user.id) && holder.get(user.id) !== key;
      if (taken) reused.push(user.id);
      else photos.push(folder);
      photos.push(
        ...photoKeys(restored, user.id).filter((photo) => !inUse.has(photo) && (taken || !photo.startsWith(folder))),
      );
    }
    if (reused.length)
      report.push(
        `CHECK: someone new had the same id before the restore: ${ids(reused)}. Don't delete their whole photo folder, since it has the new person's photos.`,
      );
    if (photos.length)
      report.push(
        "DELETE THESE PHOTOS from offroast-backups before reopening, with the slash at the end of a folder:",
        ...photos.map((photo) => `  ${photo}`),
      );
  }
  const unlisted = doomed.filter(([, user]) => !purged.has(user.hash));
  if (unlisted.length) {
    report.push(
      "ADD TO THE PURGE LIST, so a later restore deletes them too:",
      ...unlisted.map(([, user]) => `  ${PURGED_PREFIX}${user.hash}`),
    );
  }
  for (const [key] of doomed) {
    for (const table of OWNED) sql.push(`DELETE FROM ${table} WHERE user_id = ${owner(key)};`);
    sql.push(`DELETE FROM users WHERE webauthn_user_id = X'${key}';`);
    current.delete(key);
  }

  if (then) {
    const both = [...current]
      .filter(([key]) => then.has(key))
      .map(([key, user]) => ({ key, user, live: then.get(key) }));

    const moved = both.filter(({ user, live }) => user.email !== live.email);
    report.push(`Carry over a changed email: ${ids(moved.map(({ user }) => user.id))}`);
    checkShare("the email changes", moved.length, both.length);
    // Two accounts can have swapped addresses, so clear them all before setting any.
    for (const { key, user } of moved)
      sql.push(`UPDATE users SET email = 'restoring-${user.id}' WHERE webauthn_user_id = X'${key}';`);
    for (const { key, live } of moved)
      sql.push(
        `UPDATE users SET email = ${text(live.email)}, verified_at = ${text(live.verified_at)} WHERE webauthn_user_id = X'${key}';`,
      );

    const removed = both.flatMap(({ user, live }) => {
      const kept = new Set(passkeyIds(before, live.id));
      return passkeyIds(restored, user.id)
        .filter((id) => !kept.has(id))
        .map((id) => ({ id, user }));
    });
    report.push(
      `Remove passkeys that were removed since the backup: ${removed.length}${removed.length ? ` (account ${[...new Set(removed.map(({ user }) => user.id))].join(", ")})` : ""}`,
    );
    checkShare(
      "passkeys are removed",
      new Set(removed.map(({ user }) => user.id)).size,
      both.filter(({ user }) => passkeyIds(restored, user.id).length).length,
    );
    for (const { id } of removed) sql.push(`DELETE FROM passkeys WHERE id = ${text(id)};`);

    const closing = both.filter(({ user, live }) => user.deleting_at !== live.deleting_at);
    report.push(
      `Carry over a deletion that was asked for: ${ids(closing.filter(({ live }) => live.deleting_at).map(({ user }) => user.id))}`,
    );
    report.push(
      `Carry over a deletion that was canceled: ${ids(closing.filter(({ live }) => !live.deleting_at).map(({ user }) => user.id))}`,
    );
    checkShare("the deletion date changes", closing.length, both.length);
    for (const { key, live } of closing)
      sql.push(`UPDATE users SET deleting_at = ${text(live.deleting_at)} WHERE webauthn_user_id = X'${key}';`);

    const missing = [...current].filter(([key]) => !then.has(key)).map(([, user]) => user.id);
    if (missing.length) {
      report.push(
        `CHECK: not in the database from before the restore, and not on the purge list: ${ids(missing)}`,
        "  They were purged before the list existed, or lost in the failure. To delete them, run this again with --delete and their ids.",
      );
    }
    const lost = [...then]
      .filter(([key, live]) => !current.has(key) && !purged.has(live.hash) && !doomed.some(([k]) => k === key))
      .map(([, live]) => live.id);
    if (lost.length)
      report.push(
        `TELL THEM: accounts created after the backup aren't in it: ${ids(lost)}. They need to sign up again.`,
      );

    const system = (db) =>
      new Map(
        db
          .prepare("SELECT key, value FROM settings WHERE user_id = 0")
          .all()
          .map((row) => [row.key, row.value]),
      );
    const [old, live] = [system(restored), system(before)];
    for (const key of new Set([...old.keys(), ...live.keys()])) {
      // The watchdog's own counts and send times change all the time.
      if (/^(failed_signins|alert_sent):/.test(key)) continue;
      if (old.get(key) !== live.get(key))
        report.push(
          `CHECK: the app setting ${key} is ${old.get(key) ?? "not set"}. It was ${live.get(key) ?? "not set"} before the restore.`,
        );
    }
    const uses = before.prepare("SELECT code_hash, uses FROM invites").all();
    const spent = uses.filter((invite) =>
      restored.prepare("SELECT 1 FROM invites WHERE code_hash = ? AND uses < ?").get(invite.code_hash, invite.uses),
    );
    report.push(`Mark invites as used again: ${spent.length}`);
    for (const invite of spent)
      sql.push(`UPDATE invites SET uses = ${invite.uses} WHERE code_hash = ${text(invite.code_hash)};`);
  } else {
    // Any of these could have been canceled since the backup, and deleting can't be undone.
    // Skips dates that are already far enough off, so running this again finds nothing.
    const soon = new Date(now + (GRACE_DAYS - 1) * DAY).toISOString();
    if (removals) {
      // Asked before the list was made but not on it, so they canceled. Someone who asked later can't be on it.
      const asked = (user) => new Date(Date.parse(user.deleting_at) - GRACE_DAYS * DAY).toISOString();
      const canceled = [...current].filter(
        ([, user]) => user.deleting_at && asked(user) < removals.made && !removals.waiting.has(user.hash),
      );
      if (canceled.length)
        report.push(
          `CHECK: keeping accounts that were waiting to be deleted in the backup, but not on the removal list, so they canceled: ${ids(canceled.map(([, user]) => user.id))}. If that's more than you'd expect, leave out --removals.`,
        );
      if (now - Date.parse(removals.made) > 2 * DAY)
        report.push(
          `CHECK: the removal list is from ${removals.made.slice(0, 10)}. Make sure there's no newer one, since accounts removed after it come back.`,
        );
      for (const [key, user] of canceled) {
        sql.push(`UPDATE users SET deleting_at = NULL WHERE webauthn_user_id = X'${key}';`);
        user.deleting_at = null;
      }
    }
    const waiting = (user) => user.deleting_at || removals?.waiting.has(user.hash);
    const closing = [...current].filter(([, user]) => waiting(user) && !(user.deleting_at >= soon));
    const until = new Date(now + GRACE_DAYS * DAY).toISOString();
    report.push(
      `Give accounts waiting to be deleted ${GRACE_DAYS} more days: ${ids(closing.map(([, user]) => user.id))}`,
    );
    for (const [key] of closing)
      sql.push(`UPDATE users SET deleting_at = ${text(until)} WHERE webauthn_user_id = X'${key}';`);
    const passed = [...current]
      .filter(([, user]) => removals?.waiting.get(user.hash) <= new Date(now).toISOString())
      .map(([, user]) => user.id);
    if (passed.length)
      report.push(
        `CHECK: their deletion date has passed since the removal list was made: ${ids(passed)}. They may have canceled after it. To delete them now, run this again with --delete and their ids.`,
      );
    report.push(
      "TELL PEOPLE: these may be out of date, because the database from before the restore can't be read:",
      "  Email addresses. Someone who lost an old mailbox could have it work again.",
      "  Passkeys. One removed since the backup works again, for example on a lost phone.",
      `  Account deletions asked for or canceled since ${removals ? `the removal list was made, ${removals.made}` : "the backup"}.`,
      "  Accounts created since the backup are gone.",
      "CHECK: signup_mode, service_mode and invites are as they were at the time of the backup.",
    );
  }
  report.push("TELL PEOPLE: bags deleted since the backup are back, and anything added or changed since then is gone.");

  report.push(`Newest data in the backup: ${newest ?? "none"}`);
  if (newest && Date.parse(newest) < now - PURGED_DAYS * DAY)
    report.push(`CHECK: that's over ${PURGED_DAYS} days ago, and the purge list only goes back that far.`);

  return { sql: sql.join("\n") + "\n", report, gone };
}

/** Runs the plan on the local copy, so a problem shows up here and not on the real database. */
export async function applyScrub(db, { sql, gone }) {
  db.exec("PRAGMA foreign_keys = ON; PRAGMA defer_foreign_keys = OFF");
  try {
    db.exec(`BEGIN;\n${sql}COMMIT;`);
  } catch (error) {
    if (/UNIQUE constraint failed: users\.email/.test(error.message)) {
      throw new Error(
        "An address that needs carrying over belongs to another restored account, probably one of those under CHECK. Decide on that account first.",
      );
    }
    throw error;
  }
  if (db.prepare("PRAGMA foreign_key_check").all().length)
    throw new Error("The cleaned copy has rows that point to missing ones");
  for (const table of ["devices", "sessions", "login_tokens", "auth_challenges"]) {
    if (db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n) throw new Error(`${table} isn't empty`);
  }
  if ([...(await accounts(db)).values()].some((user) => gone.has(user.hash)))
    throw new Error("An account on the purge list or removal list is still there");
}

const PHOTO = /^(?:users\/\d+\/)?images\/bags\/\d+-[\w-]+\.(?:jpg|png|webp|avif|gif)$/;

/** Photos in the folder that no bag uses, such as a purged account's. */
export function unusedPhotos(db, dir) {
  const stray = readdirSync(dir).filter((name) => !["users", "images", "ledger", ".DS_Store"].includes(name));
  if (stray.length)
    throw new Error(`${dir} isn't the unpacked photos folder. It also has ${stray.slice(0, 3).join(", ")}.`);
  const photos = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .filter((key) => PHOTO.test(key));
  if (!photos.length) throw new Error(`${dir} has no photos from the app`);
  const used = new Set(photoKeys(db));
  return photos.filter((key) => !used.has(key));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      purged: { type: "string" },
      before: { type: "string" },
      "no-before": { type: "boolean" },
      removals: { type: "string" },
      delete: { type: "string" },
      photos: { type: "string" },
      "delete-photos": { type: "boolean" },
    },
  });
  if (
    positionals.length !== 1 ||
    !values.purged ||
    Boolean(values.before) === Boolean(values["no-before"]) ||
    (values.removals && values.before) ||
    (values["delete-photos"] && !values.photos)
  )
    throw new Error(USAGE);
  const alsoDelete = (values.delete?.split(",") ?? []).map(Number);
  if (alsoDelete.some((id) => !Number.isInteger(id) || id < 1))
    throw new Error("--delete takes account ids, such as 12,34");

  const purged = readPurged(values.purged);
  const restored = loadDump(readFileSync(positionals[0], "utf8"));
  const before = values.before ? loadDump(readFileSync(values.before, "utf8")) : null;
  const removals = values.removals ? readRemovals(values.removals) : null;
  const plan = await planScrub(restored, {
    before,
    purged,
    purgedDates: readPurgedDates(values.purged),
    removals,
    alsoDelete,
  });
  console.error(
    [
      `Purge list: ${purged.size} accounts${purged.size ? "" : ". CHECK: make sure it's really empty."}`,
      ...plan.report,
    ].join("\n"),
  );
  await applyScrub(restored, plan);
  if (values.photos) {
    const unused = unusedPhotos(restored, values.photos);
    console.error(
      [
        `${values["delete-photos"] ? "Deleted" : "Would delete, with --delete-photos,"} photos no bag uses: ${unused.length}`,
        ...unused.map((key) => `  ${key}`),
      ].join("\n"),
    );
    if (values["delete-photos"]) for (const key of unused) rmSync(join(values.photos, key));
  }
  process.stdout.write(plan.sql);
  console.error(
    "\nThis worked on a local copy. Nothing has changed in Cloudflare. Read the SQL, then run it on the restored database.",
  );
  console.error(
    "Reminder: these files hold members' data. Keep them in ~/offroast-exports and delete them before you finish.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
