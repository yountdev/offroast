#!/usr/bin/env node
// Usage: node scripts/restore/d1.mjs export DATABASE_ID FILE
//        node scripts/restore/d1.mjs import DATABASE_ID FILE
// Exports a D1 database to a SQL file, or runs a SQL file on one, through D1's REST API, since `cf` has neither.
// Needs CLOUDFLARE_ACCOUNT_ID, and CLOUDFLARE_API_TOKEN with D1 Edit on that account.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const POLL_MS = 1000;
const MAX_POLLS = 600;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * @typedef {{ accountId: string, token: string, databaseId: string, request?: typeof fetch, pollMs?: number, log?: (line: string) => void }} Target
 * @typedef {{ success?: boolean, status?: string, error?: string, at_bookmark?: string, signed_url?: string, upload_url?: string, filename?: string, messages?: string[], result?: { final_bookmark?: string, signed_url?: string } }} State
 */

/** @param {Target} target @param {"export" | "import"} kind @param {object} body @returns {Promise<State>} */
async function call(target, kind, body) {
  const request = target.request ?? fetch;
  const res = await request(
    `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/d1/database/${target.databaseId}/${kind}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${target.token}` },
      body: JSON.stringify(body),
    },
  );
  const data = /** @type {{ success?: boolean, result?: State, errors?: unknown[] }} */ (
    await res.json().catch(() => ({}))
  );
  if (!res.ok || !data.success || !data.result)
    throw new Error(`D1 ${kind} returned HTTP ${res.status}: ${JSON.stringify(data.errors ?? [])}`);
  if (data.result.status === "error" || data.result.success === false)
    throw new Error(`D1 ${kind} failed: ${data.result.error ?? "no reason given"}`);
  return data.result;
}

const wait = (/** @type {Target} */ target) => new Promise((resolve) => setTimeout(resolve, target.pollMs ?? POLL_MS));

/** Writes the whole database as SQL, the same file the nightly dump saves. @param {Target} target @param {string} file */
export async function exportDatabase(target, file) {
  let state = await call(target, "export", { output_format: "polling" });
  for (let poll = 0; ; poll++) {
    const url = state.result?.signed_url ?? state.signed_url;
    if (url) {
      const res = await (target.request ?? fetch)(url);
      if (!res.ok) throw new Error(`Downloading the export returned HTTP ${res.status}`);
      const sql = Buffer.from(await res.arrayBuffer());
      if (!sql.subarray(0, 6).equals(Buffer.from("PRAGMA"))) throw new Error("The export isn't SQL");
      await writeFile(file, sql, { mode: 0o600 });
      return sql.length;
    }
    if (!state.at_bookmark) throw new Error("D1 export returned no bookmark");
    if (poll >= MAX_POLLS) throw new Error("D1 export took too long");
    await wait(target);
    state = await call(target, "export", { output_format: "polling", current_bookmark: state.at_bookmark });
  }
}

/** Runs a SQL file on the database. @param {Target} target @param {string} file */
export async function importFile(target, file) {
  const sql = await readFile(file);
  const etag = createHash("md5").update(sql).digest("hex");
  const init = await call(target, "import", { action: "init", etag });
  if (!init.upload_url || !init.filename) throw new Error("D1 import returned no upload URL");
  const upload = await (target.request ?? fetch)(init.upload_url, { method: "PUT", body: sql });
  if (!upload.ok) throw new Error(`Uploading the SQL returned HTTP ${upload.status}`);
  if (upload.headers.get("ETag")?.replaceAll('"', "") !== etag)
    throw new Error("The uploaded SQL doesn't match the file");

  let state = await call(target, "import", { action: "ingest", etag, filename: init.filename });
  for (let poll = 0; state.status !== "complete"; poll++) {
    if (!state.at_bookmark) throw new Error("D1 import returned no bookmark");
    if (poll >= MAX_POLLS) throw new Error("D1 import took too long");
    await wait(target);
    state = await call(target, "import", { action: "poll", current_bookmark: state.at_bookmark });
    for (const line of state.messages ?? []) target.log?.(line);
  }
  return state.result?.final_bookmark;
}

async function main() {
  const [command, databaseId, file] = process.argv.slice(2);
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!["export", "import"].includes(command ?? "") || !databaseId || !file)
    throw new Error("Usage: d1.mjs export|import DATABASE_ID FILE");
  if (!ID.test(databaseId)) throw new Error(`${databaseId} isn't a database ID`);
  if (!accountId || !token) throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN");
  const target = { accountId, token, databaseId, log: (/** @type {string} */ line) => console.error(line) };
  if (command === "export") {
    console.error(`Exported ${await exportDatabase(target, file)} bytes to ${file}`);
  } else {
    const bookmark = await importFile(target, file);
    console.error(`Ran ${file} on ${databaseId}.${bookmark ? ` Bookmark after: ${bookmark}` : ""}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
