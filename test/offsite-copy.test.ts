import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { Decrypter, generateHybridIdentity, generateX25519Identity, identityToRecipient } from "age-encryption";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { PURGED_PREFIX } from "../src/lib/auth/purged";
import { MAX_IMAGE_BYTES } from "../src/lib/scrape-image";
import { BackupWorkflow } from "../workers/backup/index";
import { copyOffsite, planCopy, type OffsiteEnv } from "../workers/backup/offsite";
import { tarWriter } from "../workers/backup/tar";
import { localD1 } from "./helpers/d1";

vi.mock("cloudflare:workers", () => ({ env: {}, WorkflowEntrypoint: class {} }));

const DAY = "2027-01-01";
const KEY = `daily/${DAY}.sql.gz`;
const PURGED = PURGED_PREFIX + "a".repeat(64);
const PHOTOS = ["images/bags/1.webp", "users/2/images/bags/2.webp", "users/2/images/bags/3.webp"];
const TABLES = Array.from({ length: 10 }, (_, i) => `CREATE TABLE t${i} (id INTEGER);\n`).join("");
const dumpOf = (names: string[]) =>
  `PRAGMA defer_foreign_keys=TRUE;\n${TABLES}${names.map((name, i) => `INSERT INTO "bags" ("id","image_key") VALUES(${i},'${name}');\n`).join("")}`;

let d1: Awaited<ReturnType<typeof localD1>>;
let identity: string;
let recipient: string;
beforeAll(async () => {
  d1 = await localD1();
  identity = await generateHybridIdentity();
  recipient = await identityToRecipient(identity);
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.reset();
  for (const { key } of (await d1.bucket.list()).objects) await d1.bucket.delete(key);
  for (const name of PHOTOS) await d1.bucket.put(name, `photo ${name}`);
  await d1.bucket.put(PURGED, "2026-12-30");
  await d1.bucket.put("nightly/offroast-2027-01-01.json", "{}");
});

const sha1 = (data: Uint8Array) => createHash("sha1").update(data).digest("hex");

function backblaze({ capabilities = ["writeFiles"], buckets = [{ id: "bucket" }] as { id: string }[] | null, broken = "none", answer = {} as object } = {}) {
  const files = new Map<string, Uint8Array>();
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    if (url.endsWith("/b2_authorize_account")) {
      if (headers.Authorization !== `Basic ${btoa("id:secret")}`) return Response.json({ code: "bad_auth_token" }, { status: 401 });
      return Response.json({ authorizationToken: "session", apiInfo: { storageApi: { apiUrl: "https://b2.test", allowed: { capabilities, buckets } } } });
    }
    if (url === "https://b2.test/b2api/v4/b2_get_upload_url") return Response.json({ uploadUrl: "https://pod.test/up", authorizationToken: "upload" });
    const name = headers["X-Bz-File-Name"]!;
    if (url !== "https://pod.test/up" || name.includes(broken)) return Response.json({ code: "service_unavailable" }, { status: 503 });
    const data = init.body as Uint8Array;
    if (headers["X-Bz-Content-Sha1"] !== sha1(data)) return Response.json({ code: "bad_request" }, { status: 400 });
    files.set(name, data);
    return Response.json({ contentSha1: sha1(data), contentLength: data.length, ...answer });
  });
  return { files, request: request as unknown as typeof fetch & typeof request };
}

const dumps = (sql = dumpOf(PHOTOS), uploaded = new Date()) =>
  ({
    head: async () => ({}),
    get: async (key: string) => (key === KEY ? { uploaded, body: new Response(gzipSync(sql)).body, arrayBuffer: async () => new Uint8Array(gzipSync(sql)).buffer } : null),
  }) as unknown as R2Bucket;

const env = (extra: Partial<OffsiteEnv> = {}): OffsiteEnv => ({
  DB: d1.db,
  DUMPS: dumps(),
  PHOTOS: { list: (options) => d1.bucket.list(options), get: ((key: string) => d1.bucket.get(key)) as R2Bucket["get"] },
  OFFSITE: "1",
  OFFSITE_RECIPIENT: recipient,
  B2_BUCKET_ID: "bucket",
  B2_UPLOAD_KEY_ID: "id",
  B2_UPLOAD_KEY: "secret",
  ...extra,
});

/** Runs each step once, and keeps what Cloudflare would store about it. */
function steps() {
  const results: Record<string, unknown> = {};
  const step = { do: async (name: string, ...rest: unknown[]) => (results[name] = await (rest.at(-1) as () => unknown)()) };
  return { results, step: step as never };
}
const copy = (from: OffsiteEnv, request: typeof fetch, day = DAY) => copyOffsite(from, steps().step, KEY, day, request);

async function open(data: Uint8Array) {
  const age = new Decrypter();
  age.addIdentity(identity);
  return Buffer.from(await age.decrypt(data));
}

function untar(archive: Uint8Array): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), "offsite-"));
  try {
    writeFileSync(join(dir, "a.tar"), archive);
    const names = execFileSync("tar", ["-tf", "a.tar"], { cwd: dir, encoding: "utf8" }).trim().split("\n").filter(Boolean);
    execFileSync("tar", ["-xf", "a.tar"], { cwd: dir });
    return Object.fromEntries(names.map((name) => [name, readFileSync(join(dir, name), "utf8")]));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("copies the database, photos and purge list so they can be opened again", async () => {
  const { files, request } = backblaze();
  expect(await copy(env(), request)).toBe("copied 3 photos in 4 files");
  expect([...files.keys()]).toEqual(["db.sql.gz", "photos-001.tar", "photos-002.tar", "photos-003.tar", "manifest.json"].map((name) => `${DAY}/${name}.age`));

  expect(gunzipSync(await open(files.get(`${DAY}/db.sql.gz.age`)!)).toString()).toBe(dumpOf(PHOTOS));
  const opened = Object.assign({}, ...(await Promise.all([1, 2, 3].map(async (i) => untar(await open(files.get(`${DAY}/photos-00${i}.tar.age`)!))))));
  expect(opened).toEqual({ ...Object.fromEntries(PHOTOS.map((name) => [name, `photo ${name}`])), [PURGED]: "2026-12-30" });

  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  expect(manifest).toMatchObject({ version: 1, dump: KEY, tables: 10, photos: 3, missing: 0, purged: 1 });
  for (const { name, bytes, sha256 } of manifest.files) {
    const data = files.get(`${DAY}/${name}`)!;
    expect([data.length, createHash("sha256").update(data).digest("hex")]).toEqual([bytes, sha256]);
  }
});

test("copies once a month", async () => {
  const { request } = backblaze();
  await copy(env(), request);
  const calls = request.mock.calls.length;
  expect(await copy(env(), request, "2027-01-02")).toBe("already copied this month");
  expect(request).toHaveBeenCalledTimes(calls);
  expect(await copy(env(), request, "2027-02-01")).toContain("copied");
});

test("an unfinished copy has no manifest and is made again the next night", async () => {
  const failing = backblaze({ broken: "photos-002" });
  await expect(copy(env(), failing.request)).rejects.toThrow("HTTP 503");
  expect([...failing.files.keys()].some((name) => name.includes("manifest"))).toBe(false);
  const { files, request } = backblaze();
  expect(await copy(env(), request, "2027-01-02")).toContain("copied");
  expect(files.has("2027-01-02/manifest.json.age")).toBe(true);
});

test("does nothing while it's off", async () => {
  const { request } = backblaze();
  for (const OFFSITE of [undefined, "", "0"]) expect(await copy(env({ OFFSITE, B2_UPLOAD_KEY: undefined }), request)).toBe("off");
  expect(request).not.toHaveBeenCalled();
});

test("refuses a dump that's old, missing, cut short or without its photos", async () => {
  const { files, request } = backblaze();
  const refuse = async (sql: string | undefined, message: string, uploaded?: Date) => expect(copy(env({ DUMPS: dumps(sql, uploaded) }), request)).rejects.toThrow(message);
  await refuse(undefined, "more than a day old", new Date(Date.now() - 25 * 3_600_000));
  await refuse("<html>", "doesn't look like a full dump");
  await refuse("PRAGMA x;\nCREATE TABLE a (id);\n", "doesn't look like a full dump");
  await refuse(dumpOf([...PHOTOS, "images/bags/gone.webp"]), "1 of the dump's 4 photos are missing");
  await expect(copyOffsite(env(), steps().step, "daily/2027-01-05.sql.gz", DAY, request)).rejects.toThrow("isn't in the bucket");
  expect(files.size).toBe(0);
});

test("allows a few photos to be missing", async () => {
  const many = Array.from({ length: 10 }, (_, i) => `images/bags/m${i}.webp`);
  for (const name of many.slice(1)) await d1.bucket.put(name, "x");
  expect(await planCopy(env({ DUMPS: dumps(dumpOf(many)) }), KEY)).toMatchObject({ tables: 10 });
});

test("refuses a key that can do more than upload, or reach other buckets", async () => {
  for (const capabilities of [["writeFiles", "writeFileRetentions"], ["writeFiles", "deleteFiles"], []]) {
    await expect(copy(env(), backblaze({ capabilities }).request)).rejects.toThrow("should only have writeFiles");
  }
  for (const buckets of [null, [], [{ id: "other" }], [{ id: "bucket" }, { id: "other" }]]) {
    await expect(copy(env(), backblaze({ buckets }).request)).rejects.toThrow("isn't limited to the backup bucket");
  }
});

test("refuses to encrypt with anything but a post-quantum key", async () => {
  const { files, request } = backblaze();
  const old = await identityToRecipient(await generateX25519Identity());
  for (const OFFSITE_RECIPIENT of ["", old]) await expect(copy(env({ OFFSITE_RECIPIENT }), request)).rejects.toThrow("post-quantum");
  expect(files.size).toBe(0);
});

test("checks the dump's age again just before uploading it", async () => {
  const { files, request } = backblaze();
  let reads = 0;
  const DUMPS = { get: (key: string) => dumps(undefined, new Date(Date.now() - (reads++ ? 25 : 1) * 3_600_000)).get(key) } as unknown as R2Bucket;
  await expect(copy(env({ DUMPS }), request)).rejects.toThrow("more than a day old");
  expect(reads).toBe(2);
  expect(files.size).toBe(0);
});

test("stops if Backblaze saved something else", async () => {
  for (const answer of [{ contentSha1: "0".repeat(40) }, { contentLength: 1 }]) {
    await expect(copy(env(), backblaze({ answer }).request)).rejects.toThrow("incorrectly");
  }
});

test("lists what was really copied when a photo is deleted partway through", async () => {
  const many = Array.from({ length: 10 }, (_, i) => `images/bags/m${i}.webp`);
  for (const name of many.slice(1)) await d1.bucket.put(name, "x");
  const { files, request } = backblaze();
  const { step } = steps();
  const deleting = {
    do: async (name: string, ...rest: unknown[]) => {
      if (name === "Copy the database off-site") await d1.bucket.delete(many[5]!);
      return (step as { do: (...args: unknown[]) => unknown }).do(name, ...rest);
    },
  };
  // One was already gone and one goes now, before its piece is packed.
  await copyOffsite(env({ DUMPS: dumps(dumpOf([...many, ...PHOTOS])) }), deleting as never, KEY, DAY, request);
  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  expect(manifest).toMatchObject({ photos: 11, missing: 2, purged: 1 });
});

test("counts a missing photo that sorts after every piece", async () => {
  const many = Array.from({ length: 10 }, (_, i) => `images/bags/m${i}.webp`);
  for (const name of many) await d1.bucket.put(name, "x");
  const { files, request } = backblaze();
  await copy(env({ DUMPS: dumps(dumpOf([...many, "users/9/images/bags/gone.webp"])) }), request);
  expect(JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString())).toMatchObject({ missing: 1 });
});

test("a photo deleted while its piece is being packed is counted too", async () => {
  const { files, request } = backblaze();
  const PHOTOS_BUCKET = { ...env().PHOTOS, get: (async (key: string) => (key === PHOTOS[1] ? null : d1.bucket.get(key))) as unknown as R2Bucket["get"] };
  await copy(env({ PHOTOS: PHOTOS_BUCKET }), request);
  expect(JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString())).toMatchObject({ photos: 2, missing: 1 });
});

test("pieces stay small enough for a Worker, with the largest photos the app takes", async () => {
  const photo = new Uint8Array(MAX_IMAGE_BYTES);
  for (let i = 0; i < 3; i++) await d1.bucket.put(`images/bags/big${i}.webp`, photo);
  const { files, request } = backblaze();
  await copy(env(), request);
  expect(Math.max(...[...files.values()].map((data) => data.length))).toBeLessThan(11_000_000);
});

test("splits photos into pieces that together hold each one once", async () => {
  const { pieces } = await planCopy(env(), KEY, Date.now(), 30);
  expect(pieces).toEqual([
    { prefix: "images/", after: undefined, end: PHOTOS[0] },
    { prefix: "users/", after: undefined, end: PHOTOS[1] },
    { prefix: "users/", after: PHOTOS[1], end: PHOTOS[2] },
    { prefix: "ledger/", after: undefined, end: PURGED },
  ]);
});

test("stores no photo names or secrets in the workflow's history", async () => {
  const { results, step } = steps();
  await copyOffsite(env(), step, KEY, DAY, backblaze().request);
  expect(JSON.stringify(results)).not.toMatch(/secret|AGE-SECRET/);
  expect(JSON.stringify(results).length).toBeLessThan(5000);
});

test("the photo bucket is never written to", () => {
  const code = ["index", "offsite"].map((file) => readFileSync(`workers/backup/${file}.ts`, "utf8")).join("\n");
  expect(code).toContain("PHOTOS");
  expect(code).not.toMatch(/PHOTOS\.(?!list|get)\w+/);
});

test("both Workers are switched on together, for the same bucket", () => {
  const files = ["wrangler.jsonc", "workers/backup/wrangler.jsonc"].map((file) => readFileSync(file, "utf8"));
  for (const name of ["OFFSITE", "B2_BUCKET_ID"]) {
    const [app, backup] = files.map((text) => new RegExp(`"${name}": "([^"]*)"`).exec(text)?.[1]);
    expect(app).toBeDefined();
    expect(backup).toBe(app);
  }
});

test("makes tar files the usual tool can open, long names included", () => {
  const long = `users/2/images/bags/${"x".repeat(95)}.webp`;
  const archive = tarWriter([0, 513, 2000]);
  archive.add("empty", new Uint8Array());
  archive.add(long, new Uint8Array(513).fill(65));
  // The third file was deleted, which leaves the archive shorter.
  expect(untar(archive.finish())).toEqual({ empty: "", [long]: "A".repeat(513) });
  expect(() => tarWriter([0]).add("x".repeat(300), new Uint8Array())).toThrow("too long");
  expect(() => tarWriter([1]).add("grew", new Uint8Array(2000))).toThrow("changed");
});

test("a failed copy emails the owner and leaves the nightly dump alone", async () => {
  const send = vi.fn(async (_message: { subject: string; text: string }) => ({}));
  const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), {
    env: { ...env({ B2_UPLOAD_KEY: undefined }), EMAIL: { send }, OWNER_EMAIL: "o@example.com", MAIL_FROM: "a@example.com", ORIGIN: "https://a.example" },
  });
  await expect(flow.run({ timestamp: new Date(`${DAY}T07:30:00Z`) } as never, steps().step)).rejects.toThrow("B2_UPLOAD_KEY");
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]![0].subject).toBe("Off Roast's off-site backup failed");
  expect(send.mock.calls[0]![0].text).toContain("nightly database backup in Cloudflare was saved");
});
