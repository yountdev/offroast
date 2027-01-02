import { errorFields, log } from "../../src/lib/log";
import { Encrypter } from "age-encryption";
import type { WorkflowStep } from "cloudflare:workers";
import { PURGED_PREFIX } from "../../src/lib/auth/purged";
import { call, signIn } from "../../src/lib/b2";
import { fetchOk } from "../../src/lib/fetch-timeout";
import { tarWriter } from "./tar";

export interface OffsiteEnv {
  DB: D1Database;
  DUMPS: R2Bucket;
  /** A Worker's bucket access can't be read-only, so the type is. */
  PHOTOS: Pick<R2Bucket, "list" | "get">;
  /** "1" turns the monthly copy and the nightly removal list on. */
  OFFSITE?: string;
  OFFSITE_RECIPIENT: string;
  B2_BUCKET_ID: string;
  B2_UPLOAD_KEY_ID: string;
  B2_UPLOAD_KEY?: string;
}

const DAY = 86_400_000;
/** A Worker has 128 MB, and a piece is in memory about four times over while it's encrypted and sent. */
const PIECE_BYTES = 10_000_000;
/** Everything in the photo bucket except the owner's JSON backups. */
const PREFIXES = ["images/", "users/", "ledger/"];
const PIECE_CONCURRENCY = 2;
const MANIFEST_PREFIX = "offsite-manifests";
const STATE_KEY = "offsite_copy";

const RETRIES = { retries: { limit: 5, delay: "2 minutes", backoff: "constant" }, timeout: "5 minutes" } as const;
const UPLOAD_TIMEOUT_MS = 120_000;

/** One tar file's worth of photos: everything under `prefix` after `after`, up to and including `end`. */
interface Piece {
  prefix: string;
  after?: string;
  end: string;
}

interface PieceEntry {
  key: string;
  size: number;
}

interface PieceManifest {
  wanted: string[];
  entries: PieceEntry[];
}

interface Uploaded {
  name: string;
  bytes: number;
  sha256: string;
  photos: number;
  purged: number;
  /** Photos the dump uses that weren't there to copy. */
  missing: number;
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

export async function* listed(bucket: OffsiteEnv["PHOTOS"], prefix: string, startAfter?: string) {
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
  if (now - dump.uploaded.getTime() > DAY)
    throw new Error(`${key} is more than a day old, so it can't be copied off-site`);
  return dump;
}

/** The photos the dump's bags use. Read a bit at a time, since pieces need the memory. */
async function wantedPhotos(dump: R2ObjectBody) {
  const names = new Set<string>();
  let [tables, start, rest] = [0, "", ""];
  const readLine = (line: string) => {
    if (line.startsWith("CREATE TABLE")) tables++;
    if (!/^INSERT INTO "?bags"? /.test(line)) return;
    for (const [name] of line.matchAll(/(?:users\/\d+\/)?images\/bags\/[^']+/g)) names.add(name);
  };
  const decoder = new TextDecoder();
  for await (const chunk of dump.body.pipeThrough(
    new DecompressionStream("gzip"),
  ) as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    start ||= lines[0]!.slice(0, 6);
    rest = lines.pop()!;
    lines.forEach(readLine);
  }
  readLine(rest);
  return { names, complete: (start || rest).startsWith("PRAGMA") && tables >= 10, tables };
}

async function deletePieceManifests(bucket: R2Bucket, prefix: string, count: number) {
  const keys = Array.from({ length: count }, (_, i) => `${prefix}${i}.json`);
  for (let i = 0; i < keys.length; i += 1000) {
    await bucket.delete(keys.slice(i, i + 1000));
  }
}

/** Checks the dump against the photos, and splits the photos into pieces that fit in memory. */
export async function planCopy(
  env: OffsiteEnv,
  key: string,
  now = Date.now(),
  pieceBytes = PIECE_BYTES,
  day = new Date(now).toISOString().slice(0, 10),
) {
  const dump = await freshDump(env, key, now);
  const { names: wanted, complete, tables } = await wantedPhotos(dump);
  if (!complete) throw new Error(`${key} doesn't look like a full dump`);

  const perPrefix = await Promise.all(
    PREFIXES.map(async (prefix) => {
      const prefixPieces: Piece[] = [];
      const entriesByPiece: PieceEntry[][] = [];
      let bytes = 0;
      let piece: Piece | undefined;
      for await (const { key: name, size } of listed(env.PHOTOS, prefix)) {
        if (!piece || bytes + size > pieceBytes) {
          piece = { prefix, after: piece?.end, end: name };
          prefixPieces.push(piece);
          entriesByPiece.push([]);
          bytes = 0;
        }
        piece.end = name;
        bytes += size;
        entriesByPiece.at(-1)!.push({ key: name, size });
      }
      return { prefixPieces, entriesByPiece };
    }),
  );

  const pieces: Piece[] = [];
  const pieceEntries: PieceEntry[][] = [];
  const pieceByKey = new Map<string, number>();
  for (const { prefixPieces, entriesByPiece } of perPrefix) {
    for (let i = 0; i < prefixPieces.length; i++) {
      const pieceIndex = pieces.length;
      pieces.push(prefixPieces[i]!);
      const entries = entriesByPiece[i]!;
      pieceEntries.push(entries);
      for (const { key: name } of entries) pieceByKey.set(name, pieceIndex);
    }
  }

  const pieceWanted: string[][] = Array.from({ length: pieces.length }, () => []);
  let outside = 0;
  for (const name of wanted) {
    const pieceIndex = pieceByKey.get(name);
    if (pieceIndex === undefined) outside++;
    else pieceWanted[pieceIndex]!.push(name);
  }
  // A few can be deleted between the dump and now.
  if (outside * 10 > wanted.size) throw new Error(`${outside} of the dump's ${wanted.size} photos are missing`);

  const manifestPrefix = `${MANIFEST_PREFIX}/${day}/${crypto.randomUUID()}/`;
  let attemptedCount = 0;
  try {
    for (let i = 0; i < pieceWanted.length; i += 10) {
      const batch = pieceWanted.slice(i, i + 10);
      attemptedCount = i + batch.length;
      const results = await Promise.allSettled(
        batch.map(async (keys, offset) => {
          const pieceIndex = i + offset;
          const pieceManifest: PieceManifest = { wanted: keys, entries: pieceEntries[pieceIndex]! };
          return env.DUMPS.put(`${manifestPrefix}${pieceIndex}.json`, JSON.stringify(pieceManifest));
        }),
      );
      const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (rejected) throw rejected.reason;
    }
  } catch (error) {
    if (attemptedCount > 0) {
      try {
        await deletePieceManifests(env.DUMPS, manifestPrefix, attemptedCount);
      } catch (cleanupError) {
        log.error("failed_to_clean_up_partial_off_site_manifest", {
          manifestPrefix,
          attemptedCount,
          ...errorFields(cleanupError),
        });
      }
    }
    throw error;
  }

  return { saved: dump.uploaded.toISOString(), tables, outside, pieces, manifestPrefix };
}

async function encrypt(recipient: string, data: Uint8Array) {
  // Backblaze only ever holds copies made with a post-quantum key.
  if (!recipient.startsWith("age1pq1")) throw new Error("OFFSITE_RECIPIENT isn't a post-quantum public key");
  const age = new Encrypter();
  age.addRecipient(recipient);
  return age.encrypt(data);
}

export async function upload(
  env: OffsiteEnv,
  name: string,
  data: Uint8Array,
  request: typeof fetch,
  timeoutMs = UPLOAD_TIMEOUT_MS,
) {
  const file = (await encrypt(env.OFFSITE_RECIPIENT, data)) as Uint8Array<ArrayBuffer>;
  const sha1 = hex(await crypto.subtle.digest("SHA-1", file));
  const session = await signIn(
    { keyId: env.B2_UPLOAD_KEY_ID, key: env.B2_UPLOAD_KEY!, bucketId: env.B2_BUCKET_ID },
    ["writeFiles"],
    request,
  );
  const target = await call<{ uploadUrl: string; authorizationToken: string }>(
    session,
    "b2_get_upload_url",
    { bucketId: env.B2_BUCKET_ID },
    request,
  );
  const res = await fetchOk(
    target.uploadUrl,
    {
      method: "POST",
      headers: {
        Authorization: target.authorizationToken,
        "X-Bz-File-Name": name,
        "Content-Type": "application/octet-stream",
        "X-Bz-Content-Sha1": sha1,
      },
      body: file,
      timeoutMs,
      request,
    },
    (status) => `Uploading ${name} returned HTTP ${status}`,
  );
  const saved = (await res.json()) as { contentSha1?: string; contentLength?: number };
  if (saved.contentSha1 !== sha1 || saved.contentLength !== file.length)
    throw new Error(`Backblaze saved ${name} incorrectly`);
  return { name: name.split("/").pop()!, bytes: file.length, sha256: hex(await crypto.subtle.digest("SHA-256", file)) };
}

async function packPiece(bucket: OffsiteEnv["PHOTOS"], piece: Piece, entries?: PieceEntry[]) {
  let found: PieceEntry[];
  if (entries) {
    found = entries;
  } else {
    found = [];
    for await (const { key, size } of listed(bucket, piece.prefix, piece.after)) {
      if (key > piece.end) break;
      found.push({ key, size });
    }
  }
  const archive = tarWriter(found.map(({ size }) => size));
  const names: string[] = [];
  for (let i = 0; i < found.length; i += 5) {
    const batch = await Promise.all(
      found.slice(i, i + 5).map(async ({ key }) => {
        const object = await bucket.get(key);
        return object && { key, data: new Uint8Array(await object.arrayBuffer()) };
      }),
    );
    for (const file of batch) {
      // Deleted since the list was made.
      if (!file) continue;
      archive.add(file.key, file.data);
      names.push(file.key);
    }
  }
  return { archive: archive.finish(), names };
}

const lastCopy = (db: D1Database) =>
  db
    .prepare("SELECT json_extract(value, '$.month') AS month FROM settings WHERE user_id = 0 AND key = ?")
    .bind(STATE_KEY)
    .first<string>("month");

/** Copies the night's dump and all photos to Backblaze, encrypted, on the first night each month that works. */
export async function copyOffsite(
  env: OffsiteEnv,
  step: Pick<WorkflowStep, "do">,
  dumpKey: string,
  day: string,
  request: typeof fetch = fetch,
) {
  const month = day.slice(0, 7);
  if (env.OFFSITE !== "1") return "off";
  if (!env.B2_UPLOAD_KEY) throw new Error("B2_UPLOAD_KEY isn't set");
  if ((await step.do("Look up the last off-site copy", () => lastCopy(env.DB))) === month)
    return "already copied this month";

  const plan = await step.do("Check the dump and photos", RETRIES, () =>
    planCopy(env, dumpKey, Date.now(), PIECE_BYTES, day),
  );
  let manifest: {
    version: number;
    dump: string;
    saved: string;
    tables: number;
    photos: number;
    missing: number;
    purged: number;
    files: { name: string; bytes: number; sha256: string }[];
  };
  let uploadFailed = false;
  let cleanupFailure: { error: unknown } | undefined;
  try {
    const database = await step.do("Copy the database off-site", RETRIES, async () => {
      const dump = await freshDump(env, dumpKey, Date.now());
      return upload(env, `${day}/db.sql.gz.age`, new Uint8Array(await dump.arrayBuffer()), request);
    });

    const photos: Uploaded[] = new Array(plan.pieces.length);
    for (let start = 0; start < plan.pieces.length; start += PIECE_CONCURRENCY) {
      const batch = plan.pieces.slice(start, start + PIECE_CONCURRENCY);
      const uploaded = await Promise.all(
        batch.map((piece, offset) => {
          const i = start + offset;
          const name = `photos-${String(i + 1).padStart(3, "0")}.tar.age`;
          return step.do(`Copy ${name} off-site`, RETRIES, async () => {
            const manifestKey = `${plan.manifestPrefix}${i}.json`;
            const list = await env.DUMPS.get(manifestKey);
            if (!list) throw new Error(`${manifestKey} isn't in the bucket`);
            const raw = await list.json<PieceManifest | string[]>();
            const wanted = Array.isArray(raw) ? raw : raw.wanted;
            const entries = Array.isArray(raw) || !Array.isArray(raw.entries) ? undefined : raw.entries;
            const { archive, names } = await packPiece(env.PHOTOS, piece, entries);
            const copied = new Set(names);
            const purged = names.filter((photo) => photo.startsWith(PURGED_PREFIX)).length;
            return {
              ...(await upload(env, `${day}/${name}`, archive, request)),
              photos: names.length - purged,
              purged,
              missing: wanted.filter((photo) => !copied.has(photo)).length,
            };
          });
        }),
      );
      for (let offset = 0; offset < uploaded.length; offset++) {
        photos[start + offset] = uploaded[offset]!;
      }
    }

    const total = (key: "photos" | "purged" | "missing") => photos.reduce((sum, file) => sum + file[key], 0);
    manifest = {
      version: 1,
      dump: dumpKey,
      /** When the dump was saved. The restore refuses a removal list older than this. */
      saved: plan.saved,
      tables: plan.tables,
      photos: total("photos"),
      missing: plan.outside + total("missing"),
      purged: total("purged"),
      files: [database, ...photos].map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
    };
    // Last, so a folder without one is an unfinished copy.
    await step.do("Finish the off-site copy", RETRIES, async () => {
      await upload(
        env,
        `${day}/manifest.json.age`,
        new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
        request,
      );
    });
  } catch (error) {
    uploadFailed = true;
    throw error;
  } finally {
    try {
      await step.do("Clean up temporary off-site manifest", RETRIES, async () => {
        await deletePieceManifests(env.DUMPS, plan.manifestPrefix, plan.pieces.length);
      });
    } catch (cleanupError) {
      if (uploadFailed) {
        log.error("failed_to_clean_up_temporary_off_site_manifest", errorFields(cleanupError));
      } else {
        cleanupFailure = { error: cleanupError };
      }
    }
  }
  if (cleanupFailure) throw cleanupFailure.error;
  await step.do("Remember the off-site copy", RETRIES, async () => {
    await env.DB.prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
      .bind(STATE_KEY, JSON.stringify({ month, folder: day }))
      .run();
  });
  return `copied ${manifest.photos} photos in ${manifest.files.length} files`;
}
