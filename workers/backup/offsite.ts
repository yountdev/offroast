import { Encrypter } from "age-encryption";
import type { WorkflowStep } from "cloudflare:workers";
import { PURGED_PREFIX } from "../../src/lib/auth/purged";
import { call, signIn } from "../../src/lib/b2";
import { tar } from "./tar";

export interface OffsiteEnv {
  DB: D1Database;
  DUMPS: R2Bucket;
  /** A Worker's bucket access can't be read-only, so the type is. */
  PHOTOS: Pick<R2Bucket, "list" | "get">;
  /** "1" turns the monthly copy on. */
  OFFSITE?: string;
  OFFSITE_RECIPIENT: string;
  B2_BUCKET_ID: string;
  B2_UPLOAD_KEY_ID: string;
  B2_UPLOAD_KEY?: string;
}

const DAY = 86_400_000;
const PIECE_BYTES = 20_000_000;
/** Everything in the photo bucket except the owner's JSON backups. */
const PREFIXES = ["images/", "users/", "ledger/"];
const STATE_KEY = "offsite_copy";

const RETRIES = { retries: { limit: 5, delay: "2 minutes", backoff: "constant" }, timeout: "5 minutes" } as const;

/** One tar file's worth of photos: everything under `prefix` after `after`, up to and including `end`. */
interface Piece {
  prefix: string;
  after?: string;
  end: string;
}

interface Uploaded {
  name: string;
  bytes: number;
  sha256: string;
  photos: number;
  purged: number;
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

async function* listed(bucket: OffsiteEnv["PHOTOS"], prefix: string, startAfter?: string) {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : { startAfter }) });
    yield* page.objects;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/** Backblaze counts 85 days from the upload, so an old dump would outlive the 90 days the privacy page promises. */
async function freshDump(env: OffsiteEnv, key: string, now: number) {
  const dump = await env.DUMPS.get(key);
  if (!dump) throw new Error(`${key} isn't in the bucket`);
  if (now - dump.uploaded.getTime() > DAY) throw new Error(`${key} is more than a day old, so it can't be copied off-site`);
  return dump;
}

/** Checks the dump against the photos, and splits the photos into pieces that fit in memory. */
export async function planCopy(env: OffsiteEnv, key: string, now = Date.now(), pieceBytes = PIECE_BYTES) {
  const dump = await freshDump(env, key, now);
  const sql = await new Response(dump.body.pipeThrough(new DecompressionStream("gzip"))).text();
  const tables = sql.match(/^CREATE TABLE/gm)?.length ?? 0;
  if (!sql.startsWith("PRAGMA") || tables < 10) throw new Error(`${key} doesn't look like a full dump`);

  const pieces: Piece[] = [];
  const saved = new Set<string>();
  for (const prefix of PREFIXES) {
    let bytes = 0;
    let piece: Piece | undefined;
    for await (const { key: name, size } of listed(env.PHOTOS, prefix)) {
      if (!piece || bytes + size > pieceBytes) {
        piece = { prefix, after: piece?.end, end: name };
        pieces.push(piece);
        bytes = 0;
      }
      piece.end = name;
      bytes += size;
      saved.add(name);
    }
  }

  const wanted = new Set<string>();
  for (const line of sql.split("\n")) {
    if (!/^INSERT INTO "?bags"? /.test(line)) continue;
    for (const [name] of line.matchAll(/(?:users\/\d+\/)?images\/bags\/[^']+/g)) wanted.add(name);
  }
  const missing = [...wanted].filter((name) => !saved.has(name)).length;
  // A few can be deleted between the dump and now.
  if (missing * 10 > wanted.size) throw new Error(`${missing} of the dump's ${wanted.size} photos are missing`);
  return { tables, missing, pieces };
}

async function encrypt(recipient: string, data: Uint8Array) {
  // Backblaze only ever holds copies made with a post-quantum key.
  if (!recipient.startsWith("age1pq1")) throw new Error("OFFSITE_RECIPIENT isn't a post-quantum public key");
  const age = new Encrypter();
  age.addRecipient(recipient);
  return age.encrypt(data);
}

async function upload(env: OffsiteEnv, name: string, data: Uint8Array, request: typeof fetch) {
  const file = (await encrypt(env.OFFSITE_RECIPIENT, data)) as Uint8Array<ArrayBuffer>;
  const sha1 = hex(await crypto.subtle.digest("SHA-1", file));
  const session = await signIn({ keyId: env.B2_UPLOAD_KEY_ID, key: env.B2_UPLOAD_KEY!, bucketId: env.B2_BUCKET_ID }, ["writeFiles"], request);
  const target = await call<{ uploadUrl: string; authorizationToken: string }>(session, "b2_get_upload_url", { bucketId: env.B2_BUCKET_ID }, request);
  const res = await request(target.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: target.authorizationToken,
      "X-Bz-File-Name": name,
      "Content-Type": "application/octet-stream",
      "X-Bz-Content-Sha1": sha1,
    },
    body: file,
  });
  if (!res.ok) throw new Error(`Uploading ${name} returned HTTP ${res.status}`);
  const saved = (await res.json()) as { contentSha1?: string; contentLength?: number };
  if (saved.contentSha1 !== sha1 || saved.contentLength !== file.length) throw new Error(`Backblaze saved ${name} incorrectly`);
  return { name: name.split("/").pop()!, bytes: file.length, sha256: hex(await crypto.subtle.digest("SHA-256", file)) };
}

async function readPiece(bucket: OffsiteEnv["PHOTOS"], { prefix, after, end }: Piece) {
  const names: string[] = [];
  for await (const { key } of listed(bucket, prefix, after)) {
    if (key > end) break;
    names.push(key);
  }
  const files: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < names.length; i += 5) {
    const batch = await Promise.all(
      names.slice(i, i + 5).map(async (name) => {
        const object = await bucket.get(name);
        return object && { name, data: new Uint8Array(await object.arrayBuffer()) };
      }),
    );
    // Null when a photo was deleted since the list was made.
    files.push(...batch.filter((file) => file !== null));
  }
  return files;
}

const lastCopy = (db: D1Database) =>
  db.prepare("SELECT json_extract(value, '$.month') AS month FROM settings WHERE user_id = 0 AND key = ?").bind(STATE_KEY).first<string>("month");

/** Copies the night's dump and all photos to Backblaze, encrypted, on the first night each month that works. */
export async function copyOffsite(env: OffsiteEnv, step: Pick<WorkflowStep, "do">, dumpKey: string, day: string, request: typeof fetch = fetch) {
  const month = day.slice(0, 7);
  if (env.OFFSITE !== "1") return "off";
  if (!env.B2_UPLOAD_KEY) throw new Error("B2_UPLOAD_KEY isn't set");
  if ((await step.do("Look up the last off-site copy", () => lastCopy(env.DB))) === month) return "already copied this month";

  const plan = await step.do("Check the dump and photos", RETRIES, () => planCopy(env, dumpKey));
  const database = await step.do("Copy the database off-site", RETRIES, async () => {
    const dump = await freshDump(env, dumpKey, Date.now());
    return upload(env, `${day}/db.sql.gz.age`, new Uint8Array(await dump.arrayBuffer()), request);
  });

  const photos: Uploaded[] = [];
  for (const [i, piece] of plan.pieces.entries()) {
    const name = `photos-${String(i + 1).padStart(3, "0")}.tar.age`;
    photos.push(
      await step.do(`Copy ${name} off-site`, RETRIES, async () => {
        const files = await readPiece(env.PHOTOS, piece);
        const purged = files.filter((file) => file.name.startsWith(PURGED_PREFIX)).length;
        return { ...(await upload(env, `${day}/${name}`, tar(files), request)), photos: files.length - purged, purged };
      }),
    );
  }

  const total = (key: "photos" | "purged") => photos.reduce((sum, file) => sum + file[key], 0);
  const manifest = {
    version: 1,
    dump: dumpKey,
    tables: plan.tables,
    photos: total("photos"),
    missing: plan.missing,
    purged: total("purged"),
    files: [database, ...photos].map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
  };
  // Last, so a folder without one is an unfinished copy.
  await step.do("Finish the off-site copy", RETRIES, async () => {
    await upload(env, `${day}/manifest.json.age`, new TextEncoder().encode(JSON.stringify(manifest, null, 2)), request);
  });
  await step.do("Remember the off-site copy", RETRIES, async () => {
    await env.DB.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value")
      .bind(STATE_KEY, JSON.stringify({ month, folder: day }))
      .run();
  });
  return `copied ${manifest.photos} photos in ${manifest.files.length} files`;
}
