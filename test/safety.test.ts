import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { definitions } from "../src/actions/definitions";
import { OWNER_ID } from "../src/lib/auth/users";
import { dataContext } from "../src/lib/data-context";
import { getBag } from "../src/lib/db/bags";
import { changesSince } from "../src/lib/db/changes";
import { asDbError } from "../src/lib/db/errors";
import { deleteOption } from "../src/lib/db/options";
import { deleteOrder } from "../src/lib/db/pricing";
import { deleteBag, listDeletedBags, purgeDeletedBags, restoreBag } from "../src/lib/db/trash";
import { beforeScrape, beforeWrite, LIMITS, pruneCounters, serviceModeQuery } from "../src/lib/limits";
import { storeBagImageBytes, storeBagImageFromUrl } from "../src/lib/scrape-image";
import { localD1 } from "./helpers/d1";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const TODAY = "2026-12-10";
let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const ctx = () => ({ ...dataContext({ DB: d1.db, BACKUPS: d1.bucket }, OWNER_ID), today: () => TODAY });

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());
afterEach(() => vi.unstubAllGlobals());

const make = (extra = {}) =>
  definitions.bags.create.handler(
    definitions.bags.create.input.parse({
      name: "Lot 1",
      roaster: "Sey",
      origin: "Peru",
      tasting_notes: ["Plum", "Lime"],
      processing: ["Washed"],
      roast_date: "2026-11-01",
      ...extra,
    }),
    ctx(),
  );
const jpeg = (n = 10) => {
  const bytes = new Uint8Array(n).fill(7);
  bytes.set([0xff, 0xd8, 0xff, 0xda, 0, 2]);
  bytes.set([0xff, 0xd9], n - 2);
  return bytes.buffer;
};
const store = (id: number, bytes = jpeg(), old: string | null = null) =>
  storeBagImageBytes(d1.bucket, db(), OWNER_ID, id, bytes, "image/jpeg", old);

test("a deleted bag comes back exactly as it was, even after its roaster and tags are gone", async () => {
  const { id } = await make({
    order: {
      kind: "new",
      seller: "Sey",
      subscription_id: null,
      ordered_on: "2026-11-01",
      shipping_cents: 0,
      tax_cents: 0,
      discount_cents: 0,
      total_cents: 2000,
    },
  });
  await definitions.bags.freeze.handler({ id, today: "2026-11-05" }, ctx());
  await store(id);
  const plain = ({
    roaster,
    origin,
    tasting_notes,
    processing,
    freezes,
    updated_at: _,
    ...rest
  }: Awaited<ReturnType<typeof getBag>>) => ({
    ...rest,
    roaster: roaster?.name,
    origin: origin?.name,
    notes: tasting_notes.map((t) => t.name),
    processing: processing.map((t) => t.name),
    freezes: freezes.map(({ id: _id, ...f }) => f),
  });
  const before = await getBag(db(), OWNER_ID, id, TODAY);

  const deletedId = await deleteBag(db(), OWNER_ID, id);
  await expect(getBag(db(), OWNER_ID, id, TODAY)).rejects.toThrow("not found");
  const deletedList = await listDeletedBags(db(), OWNER_ID);
  expect(deletedList).toMatchObject([{ id: deletedId, name: "Lot 1", roaster: "Sey", origin: "Peru" }]);
  expect(deletedId).toBeGreaterThan(0);
  await deleteOption(db(), OWNER_ID, { table: "roasters", id: before.roaster!.id });
  await deleteOption(db(), OWNER_ID, { table: "tags", id: before.tasting_notes[0].id });

  const [trashed] = deletedList;
  await restoreBag(db(), OWNER_ID, trashed.id);
  expect(plain(await getBag(db(), OWNER_ID, id, TODAY))).toEqual(plain(before));
  expect(await listDeletedBags(db(), OWNER_ID)).toEqual([]);
  expect(
    (await changesSince(db(), OWNER_ID, new Date(Date.now() - 60_000).toISOString())).deleted.filter(
      (d) => d.table === "bags",
    ),
  ).toEqual([]);
  await expect(restoreBag(db(), OWNER_ID, trashed.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

  // Action definition returns { ok: true, deletedId } and restore by deletedId recovers the bag.
  const delRes = await definitions.bags.delete.handler({ id }, ctx());
  expect(delRes).toEqual({ ok: true, deletedId: expect.any(Number) });
  expect(delRes.deletedId).toBeGreaterThan(0);
  await definitions.bags.restore.handler({ id: delRes.deletedId }, ctx());
  expect(plain(await getBag(db(), OWNER_ID, id, TODAY))).toEqual(plain(before));
});

test("restoring works when a newer bag took the old id", async () => {
  const old = await make({ name: "Old" });
  await deleteBag(db(), OWNER_ID, old.id);
  const newer = await make({ name: "Newer" });
  expect(newer.id).toBe(old.id);
  await deleteBag(db(), OWNER_ID, newer.id);
  await make({ name: "Newest", tasting_notes: [], processing: [] });
  for (const { id } of await listDeletedBags(db(), OWNER_ID)) await restoreBag(db(), OWNER_ID, id);
  const bags = await definitions.bags.list.handler({}, ctx());
  expect(Object.fromEntries(bags.map((b) => [b.name, b.tasting_notes.length]))).toEqual({
    Old: 2,
    Newer: 2,
    Newest: 0,
  });
});

test("deleted bags and their photos are purged after 30 days", async () => {
  const [old, recent] = [await make(), await make({ name: "Recent" })];
  const res = await store(old.id);
  const key = (res as { key: string }).key;
  await deleteBag(db(), OWNER_ID, old.id, T0 - 31 * 86_400_000);
  await deleteBag(db(), OWNER_ID, recent.id, T0 - 29 * 86_400_000);
  expect(await d1.bucket.head(key)).not.toBeNull();
  await purgeDeletedBags(db(), d1.bucket, T0);
  expect(await listDeletedBags(db(), OWNER_ID)).toMatchObject([{ name: "Recent" }]);
  expect(await d1.bucket.head(key)).toBeNull();
});

test("photos live under their user and stop at the storage limit, counting deleted bags", async () => {
  const [a, b] = [await make(), await make()];
  expect(await store(a.id)).toMatchObject({ ok: true, key: expect.stringMatching(/^users\/1\/images\/bags\//) });
  await db()
    .prepare("UPDATE bags SET image_bytes = ? WHERE id = ?")
    .bind(LIMITS.imageBytes - 5, a.id)
    .run();
  expect(await store(b.id)).toMatchObject({ ok: false, reason: expect.stringContaining("photo storage") });
  await deleteBag(db(), OWNER_ID, a.id);
  expect(await store(b.id)).toMatchObject({ ok: false });
  await purgeDeletedBags(db(), d1.bucket, Date.now() + 31 * 86_400_000);
  expect(await store(b.id)).toMatchObject({ ok: true });
});

test("writes stop past the hourly limit or in read-only mode", async () => {
  await db()
    .prepare("INSERT INTO usage_counters (key, value) VALUES (?, ?)")
    .bind(`write:1:${new Date(T0).toISOString().slice(0, 13)}`, LIMITS.writesPerHour - 1)
    .run();
  await beforeWrite(db(), OWNER_ID, T0);
  await expect(beforeWrite(db(), OWNER_ID, T0)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  await beforeWrite(db(), OWNER_ID, T0 + 3_600_000);

  expect(await serviceModeQuery(db()).first("value")).toBeNull();
  await db().prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'service_mode', 'read_only')").run();
  expect(await serviceModeQuery(db()).first("value")).toBe("read_only");
  await expect(beforeWrite(db(), OWNER_ID, T0 + 3_600_000)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  await pruneCounters(db(), T0 + 5 * 3_600_000);
  expect(await db().prepare("SELECT count(*) AS n FROM usage_counters").first("n")).toBe(0);
});

test("page fetches have their own hourly limit", async () => {
  for (let i = 0; i < LIMITS.scrapesPerHour; i++) await beforeScrape(db(), OWNER_ID, T0);
  await expect(beforeScrape(db(), OWNER_ID, T0)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
});

test("the database caps tags but still lets existing ones be reused", async () => {
  await db()
    .prepare(
      "INSERT INTO tags (user_id, kind, name) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) SELECT 1, 'tasting_note', 'n' || i FROM n",
    )
    .run();
  await expect(make({ tasting_notes: ["N5"], processing: [] })).resolves.toBeTruthy();
  const err = await make({ tasting_notes: ["brand new"], processing: [] }).catch(asDbError);
  expect(err).toMatchObject({ code: "CONFLICT", message: "You've reached the limit of 1,000 tags." });
});

test("a photo link can't redirect somewhere private, and huge files are refused", async () => {
  const { id } = await make();
  const visit = vi.fn(async (url: string) =>
    url.includes("shop")
      ? new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest" } })
      : new Response("secret"),
  );
  vi.stubGlobal("fetch", visit);
  expect(await storeBagImageFromUrl(d1.bucket, db(), OWNER_ID, id, "https://shop.example.com/a.jpg")).toMatchObject({
    ok: false,
  });
  expect(visit).toHaveBeenCalledOnce();
  vi.stubGlobal(
    "fetch",
    async () => new Response(new Uint8Array(6 * 1024 * 1024), { headers: { "Content-Type": "image/jpeg" } }),
  );
  expect(await storeBagImageFromUrl(d1.bucket, db(), OWNER_ID, id, "https://shop.example.com/a.jpg")).toEqual({
    ok: false,
    reason: "Image must be under 5 MB.",
  });
});

test("purging a deleted bag leaves the same photo on a new bag with its old id", async () => {
  const old = await make();
  await store(old.id);
  await deleteBag(db(), OWNER_ID, old.id, T0 - 31 * 86_400_000);
  const newer = await make();
  expect(newer.id).toBe(old.id);
  const { key } = (await store(newer.id)) as { key: string };
  await purgeDeletedBags(db(), d1.bucket, T0);
  expect(await d1.bucket.head(key)).not.toBeNull();
});

test("a restored bag doesn't join a newer order that got its old order's id", async () => {
  const order = {
    kind: "new",
    seller: "Sey",
    subscription_id: null,
    ordered_on: "2026-11-01",
    shipping_cents: 0,
    tax_cents: 0,
    discount_cents: 0,
    total_cents: 2000,
  };
  const bag = await getBag(db(), OWNER_ID, (await make({ order })).id, TODAY);
  await deleteBag(db(), OWNER_ID, bag.id);
  await deleteOrder(db(), OWNER_ID, bag.order_id!);
  const other = await getBag(db(), OWNER_ID, (await make({ name: "Other", order })).id, TODAY);
  expect(other.order_id).toBe(bag.order_id);
  const [trashed] = await listDeletedBags(db(), OWNER_ID);
  await restoreBag(db(), OWNER_ID, trashed.id);
  const restored = (await definitions.bags.list.handler({}, ctx())).find((b) => b.name === "Lot 1")!;
  expect((await getBag(db(), OWNER_ID, restored.id, TODAY)).order_id).toBeNull();
});

test("a photo that stalls partway gives a reason instead of an error", async () => {
  const { id } = await make();
  const body = new ReadableStream({ pull: (c) => c.error(new DOMException("timed out", "TimeoutError")) });
  vi.stubGlobal("fetch", async () => new Response(body, { headers: { "Content-Type": "image/jpeg" } }));
  expect(await storeBagImageFromUrl(d1.bucket, db(), OWNER_ID, id, "https://shop.example.com/a.jpg")).toMatchObject({
    ok: false,
    reason: expect.stringContaining("Couldn't download image"),
  });
});
