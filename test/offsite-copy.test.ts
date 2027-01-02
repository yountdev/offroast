import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { Decrypter, generateHybridIdentity, generateX25519Identity, identityToRecipient } from "age-encryption";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { readRemovals } from "../scripts/restore/removals.mjs";
import { PURGED_PREFIX, purgedKey } from "../src/lib/auth/purged";
import { MAX_IMAGE_BYTES } from "../src/lib/scrape-image";
import { BackupWorkflow } from "../workers/backup/index";
import { copyOffsite, planCopy, type OffsiteEnv } from "../workers/backup/offsite";
import { listRemovals, saveRemovals } from "../workers/backup/removals";
import { tarWriter } from "../workers/backup/tar";
import { localD1 } from "./helpers/d1";
import { appConfig, backupConfig, text } from "./helpers/config";
import { deferred, withFakeDate } from "./helpers/timing";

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
  for (const name of PHOTOS) await d1.bucket.put(name, `photo ${name}`);
  await d1.bucket.put(PURGED, "2026-12-30");
  await d1.bucket.put("nightly/offroast-2027-01-01.json", "{}");
});

const sha1 = (data: Uint8Array) => createHash("sha1").update(data).digest("hex");

function backblaze({
  capabilities = ["writeFiles"],
  buckets = [{ id: "bucket" }] as { id: string }[] | null,
  broken = "none",
  answer = {} as object,
} = {}) {
  const files = new Map<string, Uint8Array>();
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    if (url.endsWith("/b2_authorize_account")) {
      if (headers.Authorization !== `Basic ${btoa("id:secret")}`)
        return Response.json({ code: "bad_auth_token" }, { status: 401 });
      return Response.json({
        authorizationToken: "session",
        apiInfo: { storageApi: { apiUrl: "https://b2.test", allowed: { capabilities, buckets } } },
      });
    }
    if (url === "https://b2.test/b2api/v4/b2_get_upload_url")
      return Response.json({ uploadUrl: "https://pod.test/up", authorizationToken: "upload" });
    const name = headers["X-Bz-File-Name"]!;
    if (url !== "https://pod.test/up" || name.includes(broken))
      return Response.json({ code: "service_unavailable" }, { status: 503 });
    const data = init.body as Uint8Array;
    if (headers["X-Bz-Content-Sha1"] !== sha1(data)) return Response.json({ code: "bad_request" }, { status: 400 });
    files.set(name, data);
    return Response.json({ contentSha1: sha1(data), contentLength: data.length, ...answer });
  });
  return { files, request: request as unknown as typeof fetch & typeof request };
}

const dumps = (sql = dumpOf(PHOTOS), uploaded = new Date()) => {
  const objects = new Map<string, string>();
  const compressed = gzipSync(sql);
  return {
    head: async () => ({}),
    get: async (key: string) => {
      if (key === KEY)
        return {
          uploaded,
          body: new Response(compressed).body,
          arrayBuffer: async () => new Uint8Array(compressed).buffer,
        };
      const value = objects.get(key);
      if (value === undefined) return null;
      return {
        uploaded: new Date(),
        body: new Response(value).body,
        arrayBuffer: async () => new TextEncoder().encode(value).buffer,
        json: async () => JSON.parse(value),
      };
    },
    put: async (key: string, value: string | Uint8Array) => {
      objects.set(key, typeof value === "string" ? value : new TextDecoder().decode(value));
      return {};
    },
    delete: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
    },
    list: async (options?: { prefix?: string }) => ({
      objects: [...objects.keys()]
        .filter((key) => !options?.prefix || key.startsWith(options.prefix))
        .map((key) => ({ key })),
      truncated: false,
    }),
  } as unknown as R2Bucket;
};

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
  const step = {
    do: async (name: string, ...rest: unknown[]) => (results[name] = await (rest.at(-1) as () => unknown)()),
  };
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
    const names = execFileSync("tar", ["-tf", "a.tar"], { cwd: dir, encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean);
    execFileSync("tar", ["-xf", "a.tar"], { cwd: dir });
    return Object.fromEntries(names.map((name) => [name, readFileSync(join(dir, name), "utf8")]));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("copies the database, photos and purge list so they can be opened again", async () => {
  const { files, request } = backblaze();
  const uploaded = new Date(Date.now() - 60_000);
  expect(await copy(env({ DUMPS: dumps(undefined, uploaded) }), request)).toBe("copied 3 photos in 4 files");
  const keys = [...files.keys()];
  expect(keys[0]).toBe(`${DAY}/db.sql.gz.age`);
  expect(keys.slice(1, -1).sort()).toEqual(["001", "002", "003"].map((part) => `${DAY}/photos-${part}.tar.age`));
  expect(keys.at(-1)).toBe(`${DAY}/manifest.json.age`);

  expect(gunzipSync(await open(files.get(`${DAY}/db.sql.gz.age`)!)).toString()).toBe(dumpOf(PHOTOS));
  const opened = Object.assign(
    {},
    ...(await Promise.all([1, 2, 3].map(async (i) => untar(await open(files.get(`${DAY}/photos-00${i}.tar.age`)!))))),
  );
  expect(opened).toEqual({
    ...Object.fromEntries(PHOTOS.map((name) => [name, `photo ${name}`])),
    [PURGED]: "2026-12-30",
  });

  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  expect(manifest).toMatchObject({
    version: 1,
    dump: KEY,
    saved: uploaded.toISOString(),
    tables: 10,
    photos: 3,
    missing: 0,
    purged: 1,
  });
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
  for (const OFFSITE of [undefined, "", "0"])
    expect(await copy(env({ OFFSITE, B2_UPLOAD_KEY: undefined }), request)).toBe("off");
  expect(request).not.toHaveBeenCalled();
});

test("refuses a dump that's old, missing, cut short or without its photos", async () => {
  const { files, request } = backblaze();
  const refuse = async (sql: string | undefined, message: string, uploaded?: Date) =>
    expect(copy(env({ DUMPS: dumps(sql, uploaded) }), request)).rejects.toThrow(message);
  await refuse(undefined, "more than a day old", new Date(Date.now() - 25 * 3_600_000));
  await refuse("<html>", "doesn't look like a full dump");
  await refuse("PRAGMA x;\nCREATE TABLE a (id);\n", "doesn't look like a full dump");
  await refuse(dumpOf([...PHOTOS, "images/bags/gone.webp"]), "1 of the dump's 4 photos are missing");
  await expect(copyOffsite(env(), steps().step, "daily/2027-01-05.sql.gz", DAY, request)).rejects.toThrow(
    "isn't in the bucket",
  );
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
  for (const OFFSITE_RECIPIENT of ["", old])
    await expect(copy(env({ OFFSITE_RECIPIENT }), request)).rejects.toThrow("post-quantum");
  expect(files.size).toBe(0);
});

test("checks the dump's age again just before uploading it", async () => {
  const { files, request } = backblaze();
  let reads = 0;
  const base = dumps();
  const DUMPS = {
    ...base,
    get: (key: string) =>
      key === KEY ? dumps(undefined, new Date(Date.now() - (reads++ ? 25 : 1) * 3_600_000)).get(key) : base.get(key),
  } as unknown as R2Bucket;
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
  const PHOTOS_BUCKET = {
    ...env().PHOTOS,
    get: (async (key: string) => (key === PHOTOS[1] ? null : d1.bucket.get(key))) as unknown as R2Bucket["get"],
  };
  await copy(env({ PHOTOS: PHOTOS_BUCKET }), request);
  expect(JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString())).toMatchObject({
    photos: 2,
    missing: 1,
  });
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
  const code = ["index", "offsite", "removals"]
    .map((file) => readFileSync(`workers/backup/${file}.ts`, "utf8"))
    .join("\n");
  expect(code).toContain("PHOTOS");
  expect(code).not.toMatch(/PHOTOS\.(?!list|get)\w+/);
});

test("both Workers are switched on together, for the same bucket", () => {
  for (const name of ["OFFSITE", "B2_BUCKET_ID"]) {
    const [app, backup] = [appConfig(), backupConfig()].map((worker) => text(worker, name));
    expect(app).toBeDefined();
    expect(backup).toBe(app);
  }
});

test("everything is filled in while it's on", () => {
  const [app, backup] = [appConfig(), backupConfig()];
  const value = text;
  if (value(app, "OFFSITE") !== "1") return;
  expect(value(app, "B2_BUCKET_ID")).toMatch(/^[0-9a-f]{24}$/);
  for (const id of [value(app, "B2_CHECK_KEY_ID"), value(backup, "B2_UPLOAD_KEY_ID")])
    expect(id).toMatch(/^[0-9A-Za-z]{25}$/);
  expect(value(app, "B2_CHECK_KEY_ID")).not.toBe(value(backup, "B2_UPLOAD_KEY_ID"));
  expect(value(backup, "OFFSITE_RECIPIENT")).toMatch(/^age1pq1[0-9a-z]{1900,}$/);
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
    env: {
      ...env({ B2_UPLOAD_KEY: undefined }),
      EMAIL: { send },
      OWNER_EMAIL: "o@example.com",
      MAIL_FROM: "a@example.com",
      ORIGIN: "https://a.example",
    },
  });
  await expect(flow.run({ timestamp: new Date(`${DAY}T07:30:00Z`) } as never, steps().step)).rejects.toThrow(
    "B2_UPLOAD_KEY",
  );
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]![0].subject).toBe("Off Roast's off-site backup failed");
  expect(send.mock.calls[0]![0].text).toContain("nightly database backup in Cloudflare was saved");
});

const addUser = (id: number, deleting: string | null) =>
  d1.db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (?, ?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ?)",
    )
    .bind(id, `${id}@example.com`, new Uint8Array(32).fill(id), deleting)
    .run();
const hashOf = async (id: number) => (await purgedKey(new Uint8Array(32).fill(id))).slice(PURGED_PREFIX.length);
const LIST = /^removals\/\d{4}-\d{2}-\d{2}\.removals\.json\.age$/;
const listIn = async (files: Map<string, Uint8Array>) =>
  JSON.parse((await open(files.get([...files.keys()].find((name) => LIST.test(name))!)!)).toString());

test("the removal list has scrambled ids and dates, and nothing else", async () => {
  await addUser(7, "2027-01-05T12:00:00.000Z");
  await addUser(8, null);
  await d1.bucket.put(`${PURGED_PREFIX}.DS_Store`, "x");
  const purgedDay = (await d1.bucket.head(PURGED))!.uploaded.toISOString().slice(0, 10);
  await withFakeDate(`${purgedDay}T23:59:59.900Z`, async () => {
    const { files, request } = backblaze();
    const { results, step } = steps();
    expect(await saveRemovals(env(), step, request)).toBe("1 removed, 1 waiting");
    expect([...files.keys()]).toEqual([expect.stringMatching(LIST)]);
    const today = new Date().toISOString().slice(0, 10);
    const list = await listIn(files);
    const ownerDay = (await d1.db
      .prepare("SELECT created_at FROM users WHERE id = 1")
      .first<string>("created_at"))!.slice(0, 10);
    expect(list).toEqual({
      version: 1,
      made: expect.stringContaining(today),
      accounts: { "2026-12-01": 2, [ownerDay]: 1 },
      removed: [{ id: "a".repeat(64), date: today }],
      waiting: [{ id: await hashOf(7), due: "2027-01-05T12:00:00.000Z" }],
    });
    expect(JSON.stringify(results)).not.toContain(await hashOf(7));

    // What the restore script accepts has to match.
    const dir = mkdtempSync(join(tmpdir(), "removals-"));
    try {
      writeFileSync(join(dir, "list"), JSON.stringify(list));
      expect(readRemovals(join(dir, "list")).removed).toContain("a".repeat(64));
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

test("an empty removal list is still saved", async () => {
  await d1.bucket.delete(PURGED);
  const { files, request } = backblaze();
  await saveRemovals(env(), steps().step, request);
  expect(await listIn(files)).toMatchObject({ removed: [], waiting: [] });
});

test("an account removed while the list is made is on both parts, not neither", async () => {
  await addUser(7, "2026-12-31T00:00:00.000Z");
  const id = await hashOf(7);
  const list = async (options?: R2ListOptions) => {
    await d1.bucket.put(PURGED_PREFIX + id, "x");
    await d1.db.prepare("DELETE FROM users WHERE id = 7").run();
    return d1.bucket.list(options);
  };
  const made = await listRemovals({ DB: d1.db, PHOTOS: { ...env().PHOTOS, list } }, Date.now());
  expect(made.accounts["2026-12-01"]).toBe(1);
  expect([made.waiting, made.removed].map((part) => part.some((entry) => entry.id === id))).toEqual([true, true]);
});

test("the list leaves out ids older than the 100 days the privacy page promises", async () => {
  const count = async (days: number) => (await listRemovals(env(), Date.now() + days * 86_400_000)).removed.length;
  expect([await count(99), await count(101)]).toEqual([1, 0]);
});

test("no list is made while it's off, or without a key", async () => {
  const { request } = backblaze();
  expect(await saveRemovals(env({ OFFSITE: "0" }), steps().step, request)).toBe("off");
  await expect(saveRemovals(env({ B2_UPLOAD_KEY: undefined }), steps().step, request)).rejects.toThrow("B2_UPLOAD_KEY");
  expect(request).not.toHaveBeenCalled();
});

test.each([
  ["the list fails", "Save the removal list off-site", true],
  ["the dump fails", "Save the dump", false],
  ["the monthly copy fails", "Look up the last off-site copy", false],
])("when %s, the others still run", async (_, failing, finishes) => {
  const { files, request } = backblaze();
  vi.stubGlobal("fetch", request);
  try {
    const ran: string[] = [];
    const step = {
      do: async (name: string, ...rest: unknown[]) => {
        if (name === failing) throw new Error("broken");
        ran.push(name);
        return name === "Save the dump" ? [KEY] : (rest.at(-1) as () => unknown)();
      },
    };
    const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), {
      env: {
        ...env(),
        EMAIL: { send: async () => ({}) },
        OWNER_EMAIL: "o@example.com",
        MAIL_FROM: "a@example.com",
        ORIGIN: "https://a.example",
      },
    });
    const run = flow.run({ timestamp: new Date(`${DAY}T07:30:00Z`) } as never, step as never);
    if (finishes) await run;
    else await expect(run).rejects.toThrow("broken");
    expect([...files.keys()].some((name) => LIST.test(name))).toBe(failing !== "Save the removal list off-site");
    if (failing !== "Save the dump" && !finishes)
      expect(ran.slice(0, 2)).toEqual(["Save the dump", "Save the removal list off-site"]);
    if (finishes) expect(ran).toEqual(expect.arrayContaining(["Save the dump", "Remember the off-site copy"]));
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a list is saved on nights without a monthly copy, but not during maintenance", async () => {
  await copy(env(), backblaze().request);
  const night = async (extra: object) => {
    const { files, request } = backblaze();
    vi.stubGlobal("fetch", request);
    try {
      const { step } = steps();
      const dumpless = {
        do: (name: string, ...rest: unknown[]) =>
          name === "Save the dump" ? [KEY] : (step as { do: (...args: unknown[]) => unknown }).do(name, ...rest),
      };
      const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), {
        env: { ...env(), ...extra },
      });
      await flow.run({ timestamp: new Date(`${DAY}T07:30:00Z`) } as never, dumpless as never);
      return [...files.keys()];
    } finally {
      vi.unstubAllGlobals();
    }
  };
  expect(await night({})).toEqual([expect.stringMatching(LIST)]);
  expect(await night({ MAINTENANCE: "1" })).toEqual([]);
});

test("reads the SQL dump exactly twice regardless of photo piece count", async () => {
  // Create enough large photos to split into multiple pieces (3+ pieces in images/ plus users/ and ledger/).
  const photo = new Uint8Array(MAX_IMAGE_BYTES);
  const extraPhotos: string[] = [];
  for (let i = 0; i < 4; i++) {
    const key = `images/bags/multi-${i}.webp`;
    extraPhotos.push(key);
    await d1.bucket.put(key, photo);
  }
  const base = dumps(dumpOf([...PHOTOS, ...extraPhotos]));
  let dumpGets = 0;
  const DUMPS = {
    ...base,
    get: vi.fn(async (key: string) => {
      if (key === KEY) dumpGets++;
      return base.get(key);
    }),
  } as unknown as R2Bucket;

  const { files, request } = backblaze();
  await copy(env({ DUMPS }), request);
  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  // db.sql.gz.age + at least 5 photo pieces
  expect(manifest.files.length).toBeGreaterThanOrEqual(6);
  expect(manifest.missing).toBe(0);
  // Once in planCopy and once in "Copy the database off-site".
  expect(dumpGets).toBe(2);
});

test("deletes temporary piece manifest objects from DUMPS after a successful copy", async () => {
  const base = dumps();
  const putKeys: string[] = [];
  const deletedKeys: string[] = [];
  const DUMPS = {
    ...base,
    put: vi.fn(async (key: string, value: string | Uint8Array) => {
      putKeys.push(key);
      return base.put(key, value);
    }),
    delete: vi.fn(async (keys: string | string[]) => {
      deletedKeys.push(...(Array.isArray(keys) ? keys : [keys]));
      return base.delete(keys);
    }),
  } as unknown as R2Bucket;

  const { request } = backblaze();
  await copy(env({ DUMPS }), request);
  expect(putKeys.length).toBe(3);
  expect(putKeys.every((key) => key.startsWith(`offsite-manifests/${DAY}/`))).toBe(true);
  expect(deletedKeys).toEqual(putKeys);
  expect((await DUMPS.list({ prefix: "offsite-manifests/" })).objects).toEqual([]);
});

test.each([
  ["database upload", "db.sql.gz.age"],
  ["photo piece upload", "photos-002"],
  ["manifest upload", "manifest.json.age"],
])("deletes temporary piece manifests and propagates original error when %s fails", async (_, broken) => {
  const base = dumps();
  const putKeys: string[] = [];
  const deletedKeys: string[] = [];
  const DUMPS = {
    ...base,
    put: vi.fn(async (key: string, value: string | Uint8Array) => {
      putKeys.push(key);
      return base.put(key, value);
    }),
    delete: vi.fn(async (keys: string | string[]) => {
      deletedKeys.push(...(Array.isArray(keys) ? keys : [keys]));
      return base.delete(keys);
    }),
  } as unknown as R2Bucket;

  const { request } = backblaze({ broken });
  await expect(copy(env({ DUMPS }), request)).rejects.toThrow("HTTP 503");
  expect(putKeys.length).toBe(3);
  expect(putKeys.every((key) => key.startsWith(`offsite-manifests/${DAY}/`))).toBe(true);
  expect(deletedKeys).toEqual(putKeys);
  expect((await DUMPS.list({ prefix: "offsite-manifests/" })).objects).toEqual([]);
});

test("preserves original upload error if manifest cleanup also throws", async () => {
  const base = dumps();
  const DUMPS = {
    ...base,
    delete: vi.fn(async () => {
      throw new Error("R2 delete failed");
    }),
  } as unknown as R2Bucket;
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(copy(env({ DUMPS }), backblaze({ broken: "photos-001" }).request)).rejects.toThrow("HTTP 503");
    expect(DUMPS.delete).toHaveBeenCalledOnce();
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "failed_to_clean_up_temporary_off_site_manifest",
        errorMessage: "R2 delete failed",
      }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("deletes partial manifests across prior and failed batches when planCopy fails mid-batch", async () => {
  const extraPhotos = Array.from({ length: 12 }, (_, i) => `images/bags/batch-${String(i).padStart(2, "0")}.webp`);
  for (const name of extraPhotos) await d1.bucket.put(name, `photo ${name}`);
  const base = dumps(dumpOf([...PHOTOS, ...extraPhotos]));
  const deletedKeys: string[] = [];
  const DUMPS = {
    ...base,
    put: vi.fn(async (key: string, value: string | Uint8Array) => {
      if (key.endsWith("/12.json")) throw new Error("R2 put failed on 12");
      if (key.endsWith("/14.json")) await new Promise((resolve) => setTimeout(resolve, 15));
      return base.put(key, value);
    }),
    delete: vi.fn(async (keys: string | string[]) => {
      deletedKeys.push(...(Array.isArray(keys) ? keys : [keys]));
      return base.delete(keys);
    }),
  } as unknown as R2Bucket;

  // 16 pieces total (15 photos + 1 purged): batch 0 is 0..9, batch 1 is 10..15.
  await expect(planCopy(env({ DUMPS }), KEY, Date.now(), 1, DAY)).rejects.toThrow("R2 put failed on 12");
  expect(deletedKeys).toHaveLength(16);
  const prefix = deletedKeys[0]!.slice(0, deletedKeys[0]!.lastIndexOf("/") + 1);
  expect(prefix).toMatch(new RegExp(`^offsite-manifests/${DAY}/`));
  expect(deletedKeys).toEqual(Array.from({ length: 16 }, (_, i) => `${prefix}${i}.json`));
  expect((await DUMPS.list({ prefix: "offsite-manifests/" })).objects).toEqual([]);
});

test("logs partial manifest cleanup failure and preserves original planCopy write error", async () => {
  const base = dumps();
  const deletedKeys: string[] = [];
  const DUMPS = {
    ...base,
    put: vi.fn(async (key: string, value: string | Uint8Array) => {
      if (key.endsWith("/2.json")) throw new Error("R2 put failed");
      return base.put(key, value);
    }),
    delete: vi.fn(async (keys: string | string[]) => {
      deletedKeys.push(...(Array.isArray(keys) ? keys : [keys]));
      throw new Error("R2 delete failed");
    }),
  } as unknown as R2Bucket;

  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(planCopy(env({ DUMPS }), KEY, Date.now(), 1, DAY)).rejects.toThrow("R2 put failed");
    expect(DUMPS.delete).toHaveBeenCalledOnce();
    expect(deletedKeys).toHaveLength(4);
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "failed_to_clean_up_partial_off_site_manifest",
        manifestPrefix: expect.stringMatching(new RegExp(`^offsite-manifests/${DAY}/`)),
        attemptedCount: 4,
        errorName: "Error",
        errorMessage: "R2 delete failed",
      }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("bounds piece step concurrency to 2 and preserves manifest.files order", async () => {
  const { files, request } = backblaze();
  let active = 0;
  let maxActive = 0;
  const baseStep = steps().step as { do: (name: string, ...rest: unknown[]) => Promise<unknown> };
  const photos001Gate = deferred();
  const trackingStep = {
    do: async (name: string, ...rest: unknown[]) => {
      if (!name.startsWith("Copy photos-")) return baseStep.do(name, ...rest);
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        // Hold photos-001 until photos-002 completes so it finishes second inside the first batch of 2.
        if (name.includes("photos-001")) await photos001Gate.promise;
        return await baseStep.do(name, ...rest);
      } finally {
        if (name.includes("photos-002")) photos001Gate.resolve();
        active--;
      }
    },
  };

  await copyOffsite(env(), trackingStep as never, KEY, DAY, request);
  expect(maxActive).toBe(2);
  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  expect(manifest.files.map((file: { name: string }) => file.name)).toEqual([
    "db.sql.gz.age",
    "photos-001.tar.age",
    "photos-002.tar.age",
    "photos-003.tar.age",
  ]);
});

test("avoids repeated decompression of a large gzipped SQL dump across multiple pieces", async () => {
  // Build a multi-megabyte uncompressed SQL dump (~4 MB) with many rows so gzip decompression + scanning is measurable.
  const filler = "x".repeat(400);
  const bigSql = [
    "PRAGMA defer_foreign_keys=TRUE;\n",
    TABLES,
    ...PHOTOS.map((name, i) => `INSERT INTO "bags" ("id","image_key") VALUES(${i},'${name}');\n`),
    ...Array.from({ length: 8_000 }, (_, i) => `INSERT INTO "t0" ("id","note") VALUES(${i},'${filler}');\n`),
  ].join("");
  const compressed = gzipSync(bigSql);
  expect(bigSql.length).toBeGreaterThan(3_000_000);

  let dumpGets = 0;
  let decompressCalls = 0;
  const base = dumps(bigSql);
  const DUMPS = {
    ...base,
    get: async (key: string) => {
      if (key !== KEY) return base.get(key);
      dumpGets++;
      return {
        uploaded: new Date(),
        get body() {
          decompressCalls++;
          return new Response(compressed).body;
        },
        arrayBuffer: async () => new Uint8Array(compressed).buffer,
      };
    },
  } as unknown as R2Bucket;

  // Put enough photos to create 5 pieces (3 in images/, 1 in users/, 1 in ledger/).
  const photo = new Uint8Array(MAX_IMAGE_BYTES);
  await d1.bucket.put("images/bags/bench-0.webp", photo);
  await d1.bucket.put("images/bags/bench-1.webp", photo);
  await d1.bucket.put("images/bags/bench-2.webp", photo);

  const plan = await planCopy(env({ DUMPS }), KEY, Date.now(), undefined, DAY);
  expect(plan.pieces.length).toBeGreaterThanOrEqual(4);

  // Verify persisted per-piece manifests are readable directly without re-reading the dump.
  for (let i = 0; i < plan.pieces.length; i++) {
    const obj = await DUMPS.get(`${plan.manifestPrefix}${i}.json`);
    const pieceManifest = await obj!.json<{ wanted: string[]; entries: { key: string; size: number }[] }>();
    expect(Array.isArray(pieceManifest.wanted)).toBe(true);
    expect(Array.isArray(pieceManifest.entries)).toBe(true);
    expect(pieceManifest.entries.length).toBeGreaterThan(0);
    for (const entry of pieceManifest.entries) {
      expect(typeof entry.key).toBe("string");
      expect(typeof entry.size).toBe("number");
    }
  }

  // Reset counters and verify a full copyOffsite run fetches the dump twice and decompresses it only once.
  dumpGets = 0;
  decompressCalls = 0;
  const { request } = backblaze();
  await copy(env({ DUMPS }), request);
  expect(dumpGets).toBe(2);
  expect(decompressCalls).toBe(1);
});

test("passes AbortSignal to Backblaze uploads, uses a shorter timeout for removals, and cancels error bodies", async () => {
  const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
  try {
    const archiveRun = backblaze();
    await copy(env(), archiveRun.request);
    for (const call of archiveRun.request.mock.calls) {
      expect(call[1]?.signal).toBeInstanceOf(AbortSignal);
    }
    const archiveTimeouts = timeoutSpy.mock.calls.map(([ms]) => ms);
    const maxArchiveTimeout = Math.max(...archiveTimeouts);

    timeoutSpy.mockClear();
    const removalsRun = backblaze();
    await saveRemovals(env(), steps().step, removalsRun.request);
    for (const call of removalsRun.request.mock.calls) {
      expect(call[1]?.signal).toBeInstanceOf(AbortSignal);
    }
    const removalTimeouts = timeoutSpy.mock.calls.map(([ms]) => ms);
    const maxRemovalTimeout = Math.max(...removalTimeouts);
    expect(maxRemovalTimeout).toBeLessThan(maxArchiveTimeout);
    expect(maxRemovalTimeout).toBeLessThan(60_000);

    const cancel = vi.fn(async () => {});
    const failingUpload = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (url.endsWith("/b2_authorize_account")) {
        return Response.json({
          authorizationToken: "session",
          apiInfo: {
            storageApi: {
              apiUrl: "https://b2.test",
              allowed: { capabilities: ["writeFiles"], buckets: [{ id: "bucket" }] },
            },
          },
        });
      }
      if (url === "https://b2.test/b2api/v4/b2_get_upload_url") {
        return Response.json({ uploadUrl: "https://pod.test/up", authorizationToken: "upload" });
      }
      const res = new Response("unavailable", { status: 503 });
      vi.spyOn(res.body!, "cancel").mockImplementation(cancel);
      return res;
    }) as unknown as typeof fetch;

    await expect(saveRemovals(env(), steps().step, failingUpload)).rejects.toThrow("returned HTTP 503");
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    timeoutSpy.mockRestore();
  }
});

test("lists PHOTOS only during planning and never during piece uploads", async () => {
  const photo = new Uint8Array(MAX_IMAGE_BYTES);
  const extraPhotos: string[] = [];
  for (let i = 0; i < 4; i++) {
    const key = `images/bags/nolist-${i}.webp`;
    extraPhotos.push(key);
    await d1.bucket.put(key, photo);
  }

  let planDone = false;
  let planListCalls = 0;
  let uploadListCalls = 0;
  const listSpy = vi.fn(async (options?: R2ListOptions) => {
    if (planDone) uploadListCalls++;
    else planListCalls++;
    return d1.bucket.list(options);
  });
  const baseStep = steps().step as { do: (name: string, ...rest: unknown[]) => Promise<unknown> };
  const trackingStep = {
    do: async (name: string, ...rest: unknown[]) => {
      const result = await baseStep.do(name, ...rest);
      if (name === "Check the dump and photos") planDone = true;
      return result;
    },
  };

  const { files, request } = backblaze();
  await copyOffsite(
    env({
      DUMPS: dumps(dumpOf([...PHOTOS, ...extraPhotos])),
      PHOTOS: { ...env().PHOTOS, list: listSpy },
    }),
    trackingStep as never,
    KEY,
    DAY,
    request,
  );

  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  // db.sql.gz.age + at least 5 photo pieces
  expect(manifest.files.length).toBeGreaterThanOrEqual(6);
  expect(manifest.photos).toBe(PHOTOS.length + extraPhotos.length);
  expect(manifest.missing).toBe(0);
  // Planning lists each of the 3 prefixes once; upload steps perform zero PHOTOS.list calls.
  expect(planListCalls).toBe(3);
  expect(uploadListCalls).toBe(0);
  expect(listSpy).toHaveBeenCalledTimes(3);
});

test("falls back to listing PHOTOS for legacy string[] piece manifests during a rolling deploy", async () => {
  const base = dumps();
  const DUMPS = {
    ...base,
    put: async (key: string, value: string | Uint8Array) => {
      if (key.startsWith(`offsite-manifests/${DAY}/`) && key.endsWith(".json")) {
        const parsed = JSON.parse(typeof value === "string" ? value : new TextDecoder().decode(value)) as {
          wanted: string[];
        };
        // Simulate an older planner that wrote only string[] wanted keys.
        return base.put(key, JSON.stringify(parsed.wanted));
      }
      return base.put(key, value);
    },
  } as unknown as R2Bucket;

  const listSpy = vi.fn((options?: R2ListOptions) => d1.bucket.list(options));
  const { files, request } = backblaze();
  expect(await copy(env({ DUMPS, PHOTOS: { ...env().PHOTOS, list: listSpy } }), request)).toBe(
    "copied 3 photos in 4 files",
  );

  // 3 planning calls + 3 fallback calls (one per piece).
  expect(listSpy).toHaveBeenCalledTimes(6);
  const manifest = JSON.parse((await open(files.get(`${DAY}/manifest.json.age`)!)).toString());
  expect(manifest).toMatchObject({ photos: 3, missing: 0, purged: 1 });
  const opened = Object.assign(
    {},
    ...(await Promise.all([1, 2, 3].map(async (i) => untar(await open(files.get(`${DAY}/photos-00${i}.tar.age`)!))))),
  );
  expect(opened).toEqual({
    ...Object.fromEntries(PHOTOS.map((name) => [name, `photo ${name}`])),
    [PURGED]: "2026-12-30",
  });
});
