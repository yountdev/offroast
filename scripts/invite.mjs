// Makes an invite code and the SQL that adds it. The database only ever holds the code's hash.
// Usage: node scripts/invite.mjs [--note "who it's for"] [--uses 1] [--days 30]
import { createHash, randomInt } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// No 0/O or 1/I/L, so a code reads the same on any screen.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** @param {{ note?: string | null, uses?: number, days?: number }} [options] */
export function newInvite({ note = null, uses = 1, days = 30 } = {}, now = Date.now()) {
  if (!(Number.isInteger(uses) && uses > 0 && Number.isInteger(days) && days > 0))
    throw new Error("--uses and --days must be whole numbers above 0");
  const letters = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const hash = createHash("sha256").update(letters).digest("base64url");
  const text = (value) => (value === null ? "NULL" : `'${value.replaceAll("'", "''")}'`);
  const date = (ms) => text(new Date(ms).toISOString());
  return {
    code: letters.match(/.{4}/g).join("-"),
    sql: `INSERT INTO invites (code_hash, note, max_uses, expires_at, created_at) VALUES (${text(hash)}, ${text(note)}, ${uses}, ${date(now + days * 86_400_000)}, ${date(now)});`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: { note: { type: "string" }, uses: { type: "string" }, days: { type: "string" } },
  });
  const { code, sql } = newInvite({
    note: values.note,
    uses: Number(values.uses ?? 1),
    days: Number(values.days ?? 30),
  });
  console.error(`Send this link: https://offroast.app/signup#invite=${code}\n\nRun this on the database:`);
  console.log(sql);
}
