import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import init from "sql.js";
import { describe, expect, it, vi } from "vitest";
import { adapter } from "../src/demo/adapter";
import { open } from "../src/demo/database";
import { load } from "../src/demo/load";
import { REPLACED_IMAGES } from "../src/demo/replaced-images";
import { populate } from "../src/demo/seed";
import { SEED_DAY, shiftDates } from "../src/demo/snapshot";
import { loadQueue } from "../src/views/Queue";
import { createBag, freezeBag, getBag, listBags, thawBag } from "../src/lib/db/bags";
import { deleteBag } from "../src/lib/db/trash";
import { bagCreate } from "../src/shared/schemas";
import { daysBetween } from "../src/shared/dates";
import { listOrders, listSubscriptions, loadSpend } from "../src/lib/db/pricing";
import { getSettings } from "../src/lib/db/stats";
import { OWNER_ID } from "../src/lib/auth/users";

async function queueOn(today: string) {
  const SQL = await init();
  const sql = new SQL.Database();
  populate(sql, today);
  const db = adapter(sql);
  const [settings, data] = await Promise.all([getSettings(db, OWNER_ID), loadQueue(db, OWNER_ID, today)]);
  sql.close();
  return { today, settings, data };
}

describe("browser demo", () => {
  it("keeps the first-visit Queue snapshot current (run vitest -u to refresh it)", async () => {
    const snapshot = await queueOn(SEED_DAY);
    await expect(JSON.stringify(snapshot, null, 2) + "\n").toMatchFileSnapshot("../src/demo/queue-snapshot.json");
  });

  it("shifts the Queue snapshot to match a real load on any day", async () => {
    const day = "2028-02-29";
    expect(shiftDates(await queueOn(SEED_DAY), daysBetween(SEED_DAY, day))).toEqual(await queueOn(day));
  });

  it("shifts the collection without changing ages or sharing edits", async () => {
    const SQL = await init();
    const first = new SQL.Database();
    const today = "2028-02-29";
    populate(first, today);
    const db = adapter(first);
    const bags = await listBags(db, OWNER_ID, {}, today);
    expect(bags).toHaveLength(96);
    expect(bags.every((b) => b.image_key && existsSync("public/demo-bags/" + b.image_key.split("/").pop()))).toBe(true);
    expect(daysBetween(bags.find((b) => b.id === 1)!.roast_date!, today)).toBe(daysBetween("2026-01-12", "2026-12-13"));
    const sealed = bags.find((b) => b.state === "sealed")!;
    const second = new SQL.Database(first.export());
    await freezeBag(db, OWNER_ID, sealed.id, today);
    expect((await getBag(adapter(second), OWNER_ID, sealed.id, today)).state).toBe("sealed");
    const restored = new SQL.Database(first.export());
    expect((await getBag(adapter(restored), OWNER_ID, sealed.id, today)).state).toBe("frozen");
    const thawed = await thawBag(adapter(restored), OWNER_ID, sealed.id, today, "open");
    expect(thawed).toMatchObject({
      state: "open",
      opened_on: today,
      previous: { state: "sealed", opened_on: null, emptied_on: null },
    });
    first.close();
    second.close();
    restored.close();
  });

  it("adds a bag as frozen", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    populate(sql, "2026-12-13");
    const { today: _today, ...input } = bagCreate.parse({ name: "Frozen on arrival", state: "sealed", frozen: true });
    const bag = await createBag(adapter(sql), OWNER_ID, input, "2026-12-13");
    expect(bag).toMatchObject({
      state: "frozen",
      freezes: [expect.objectContaining({ started_on: "2026-12-13", state_before: "sealed" })],
    });
    sql.close();
  });

  it("prevents stale tabs from overwriting edits or restoring reset photos", async () => {
    await init();
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const [first, stale] = await Promise.all([open(), open()]);
      expect([first, stale].filter((store) => store.seededToday)).toHaveLength(1);
      const rename = (db: D1Database) => db.prepare("UPDATE bags SET name='Changed' WHERE id=1").run();
      await first.write(async (db) => {
        await rename(db);
        await db.prepare("INSERT INTO photos VALUES ('old', X'00', 'image/png')").run();
      });
      await expect(stale.write((db) => db.prepare("UPDATE bags SET name='Old' WHERE id=1").run())).rejects.toThrow(
        /another tab/,
      );
      const second = await open();
      expect(second.seededToday).toBeUndefined();
      expect(await second.db.prepare("SELECT name FROM bags WHERE id=1").first()).toEqual({ name: "Changed" });
      await first.restart();
      await expect(second.write(rename)).rejects.toThrow(/another tab/);
      const reopened = await open();
      expect(await reopened.db.prepare("SELECT key FROM photos").first()).toBeNull();
      await reopened.write(rename);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reseeds a demo saved before the latest migration", async () => {
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    const collection = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open("offroast-demo", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("collection");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    try {
      const before = await collection();
      await new Promise<void>((resolve) => {
        const tx = before.transaction("collection", "readwrite");
        tx.objectStore("collection").put(new Uint8Array([1]), "v8-0016_sync");
        tx.oncomplete = () => resolve();
      });
      const store = await open();
      expect(store.seededToday).toBeDefined();
      expect((await listSubscriptions(store.db, OWNER_ID)).some((s) => s.ended)).toBe(true);
      const after = await collection();
      const keys = await new Promise<IDBValidKey[]>((resolve) => {
        const req = after.transaction("collection").objectStore("collection").getAllKeys();
        req.onsuccess = () => resolve(req.result);
      });
      const latest = (await readdir("migrations"))
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .at(-1)!
        .replace(".sql", "");
      expect(keys).toEqual([`v8-${latest}`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["4-acf3eaff145d", "4-5c14f4bf8289"])("updates saved demo image %s and keeps edits", async (oldImage) => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const file = (name: string) => `images/bags/${name}.webp`;
    try {
      const saved = await open();
      let added = 0;
      await saved.write(async (db) => {
        for (const [from, to] of Object.entries(REPLACED_IMAGES))
          await db.prepare("UPDATE bags SET image_key=? WHERE image_key=?").bind(file(from), file(to)).run();
        await db.prepare("UPDATE bags SET name='Renamed', image_key=? WHERE id=4").bind(file(oldImage)).run();
        await db.prepare("UPDATE bags SET image_key='upload-5' WHERE id=5").run();
        await db.prepare("UPDATE bags SET image_key=NULL WHERE id=7").run();
        await deleteBag(db, OWNER_ID, 13);
        added = (await createBag(db, OWNER_ID, bagCreate.parse({ name: "Mine", state: "sealed" }), "2026-12-13")).id;
      });

      const store = await open();
      expect(store.seededToday).toBeUndefined();
      const check = async () => {
        const bags = await listBags(store.db, OWNER_ID, {}, "2026-12-13");
        const image = (id: number) => bags.find((b) => b.id === id)!.image_key;
        expect(
          bags.filter(
            (b) =>
              b.image_key &&
              b.image_key !== "upload-5" &&
              !existsSync("public/demo-bags/" + b.image_key.split("/").pop()),
          ),
        ).toEqual([]);
        expect(bags.find((b) => b.id === 4)).toMatchObject({
          name: "Renamed",
          image_key: file(REPLACED_IMAGES[oldImage]),
        });
        expect(image(1)).toBe(file(REPLACED_IMAGES["1-79abf5b8e265"]));
        expect(image(5)).toBe("upload-5");
        expect(image(7)).toBeNull();
        expect(bags.find((b) => b.id === added)!.name).toBe("Mine");
      };
      await check();
      await expect(
        store.write(async () => {
          throw new Error("failed edit");
        }),
      ).rejects.toThrow("failed edit");
      await check();
      expect(await store.db.prepare("SELECT image_key FROM deleted_bags").first()).toEqual({
        image_key: file(REPLACED_IMAGES["13-9bd4610356b9"]),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back when workers are blocked and requests the sample Queue only on first open", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const worker = vi.fn(
      class {
        constructor() {
          throw new Error("Worker blocked");
        }
      },
    );
    vi.stubGlobal("Worker", worker);
    const onFresh = vi.fn();
    try {
      const first = await open(onFresh);
      expect(first.seededToday).toBeDefined();
      await first.restart();
      expect((await open(onFresh)).seededToday).toBeUndefined();
      expect(onFresh).toHaveBeenCalledTimes(1);
      expect(worker).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads settings once per demo screen and uses complete collections for Rewind", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const store = await open();
      const db = store.db;
      const prepare = vi.spyOn(db, "prepare");
      for (const path of ["/", "/all", "/board", "/stats", "/bags/1"]) {
        vi.stubGlobal("location", new URL("https://example.org/demo#" + path));
        prepare.mockClear();
        const screen = await load({ ...store, db });
        const queries = prepare.mock.calls.map(([sql]) => sql);
        expect(queries.filter((sql) => sql.includes("SELECT key, value FROM settings"))).toHaveLength(1);
        if (["/all", "/board", "/stats"].includes(path)) {
          expect(queries.some((sql) => sql.includes("MIN(roast_date)"))).toBe(false);
          if (screen.page.view === "Stats") expect(screen.rewindOn).toBe(screen.page.data.showRewind);
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens Settings on Bags, since the demo has no account", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const replaceState = vi.fn();
    vi.stubGlobal("history", { state: null, replaceState });
    try {
      const store = await open();
      for (const path of ["/settings", "/settings/account"]) {
        vi.stubGlobal("location", new URL("https://example.org/demo#" + path));
        expect((await load(store)).path).toBe("/settings/bags");
        expect(replaceState).toHaveBeenLastCalledWith(null, "", "/demo#/settings/bags");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prices every bag but one gift, with full boxes", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    populate(sql, "2026-12-13");
    const db = adapter(sql);
    expect(
      (await listSubscriptions(db, OWNER_ID)).map((s) => [s.seller, s.bags_per_box, s.box_cents, s.active]),
    ).toEqual([
      ["H&S", 2, 3200, true],
      ["Sey", 1, 2700, true],
      ["Shoebox", 2, 3200, true],
      ["Hydrangea", 1, 3100, false],
      ["Onyx", 1, 3000, false],
    ]);
    const named = (await listSubscriptions(db, OWNER_ID)).filter((s) => s.name).map((s) => [s.seller, s.name, s.ended]);
    expect(named).toEqual([
      ["Sey", "Filter", false],
      ["Onyx", "Explorer", true],
    ]);
    const orders = await listOrders(db, OWNER_ID);
    expect(orders.every((o) => !o.summary.startsWith("No bags") && !o.summary.includes(" of "))).toBe(true);
    expect(await db.prepare("SELECT count(*) AS n FROM bags WHERE order_id IS NULL").first()).toEqual({ n: 1 });
    const spend = await loadSpend(db, OWNER_ID, "2026-12-13");
    expect(spend.orders).toBe(orders.length);
    expect(spend.box.orders).toBeGreaterThan(0);
    expect(spend.oneOff.orders).toBeGreaterThan(0);
    sql.close();
  });

  it("rolls back the entire batch when a statement fails", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    sql.run("CREATE TABLE items (id INTEGER PRIMARY KEY)");
    const db = adapter(sql);
    const insert = db.prepare("INSERT INTO items VALUES (?)").bind(1);
    await expect(db.batch([insert, insert])).rejects.toThrow();
    expect(await db.prepare("SELECT * FROM items").first()).toBeNull();
    sql.close();
  });

  it("defers loading action definitions until first call, validates input, and retries after import failure", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("location", new URL("https://example.org/demo#/"));
    try {
      const store = await open();
      vi.resetModules();
      vi.doMock("astro:actions", () => ({ actions: {} }));
      const client = await import("../src/lib/client");
      const { connect } = await import("../src/demo/actions");
      const { definitions } = await import("../src/actions/definitions");

      let attempts = 0;
      const loadDefinitions = vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Network offline");
        return definitions;
      });

      connect(store, loadDefinitions);
      expect(loadDefinitions).not.toHaveBeenCalled();

      // Proxy guards: groups must not look like thenables or break symbol lookups.
      expect((client.actions.bags as unknown as Record<string, unknown>).then).toBeUndefined();
      expect((client.actions.bags as unknown as Record<symbol, unknown>)[Symbol.toStringTag]).toBeUndefined();
      expect(await Promise.resolve(client.actions.bags)).toBe(client.actions.bags);

      // Photo uploads work without loading action definitions.
      const photo = new File([new Uint8Array([1, 2, 3])], "bag.png", { type: "image/png" });
      const uploadRes = await client.upload(1, photo);
      expect(uploadRes.status).toBe(200);
      expect(await uploadRes.json()).toEqual({ image_key: "upload-1" });
      expect(loadDefinitions).not.toHaveBeenCalled();

      // First action call fails during import -> returns error and clears cache for retry.
      const failed = await client.actions.settings.get();
      expect(failed).toEqual({ error: { message: "Network offline" } });
      expect(loadDefinitions).toHaveBeenCalledTimes(1);

      // Retry succeeds and caches definitions for subsequent calls.
      const settingsRes = await client.actions.settings.get();
      expect(settingsRes.error).toBeUndefined();
      expect(settingsRes.data).toBeDefined();
      expect(loadDefinitions).toHaveBeenCalledTimes(2);

      // Subsequent write action reuses the cached definitions promise.
      const created = await client.actions.bags.create({ name: "Lazy proxy roast", state: "sealed" });
      expect(created.error).toBeUndefined();
      expect(created.data).toMatchObject({ name: "Lazy proxy roast", state: "sealed" });
      expect(loadDefinitions).toHaveBeenCalledTimes(2);

      // pricing.orderChoices runs as a read action (without calling store.write).
      const writeSpy = vi.spyOn(store, "write");
      const choicesRes = await client.actions.pricing.orderChoices({ today: "2026-12-13", current: null });
      expect(choicesRes.error).toBeUndefined();
      expect(choicesRes.data).toMatchObject({
        orders: expect.any(Array),
        subscriptions: expect.any(Array),
        sellers: expect.any(Array),
      });
      expect(writeSpy).not.toHaveBeenCalled();
      writeSpy.mockRestore();

      // Zod validation error is surfaced in the standard error shape.
      const invalid = await client.actions.notes.add({ bag_id: -1, body: "" });
      expect(invalid.data).toBeUndefined();
      expect(invalid.error?.message).toBeTruthy();

      // Unknown action key returns the standard error object.
      const unknown = await (
        client.actions.bags as unknown as Record<string, () => Promise<{ error?: { message: string } }>>
      ).nonexistent();
      expect(unknown).toEqual({ error: { message: "Unknown action: bags.nonexistent" } });
    } finally {
      vi.doUnmock("astro:actions");
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });

  it("loads dynamically imported route branches for add, edit, and settings/prices", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const store = await open();
      vi.stubGlobal("location", new URL("https://example.org/demo#/add"));
      expect((await load(store)).page.view).toBe("Add a bag");
      vi.stubGlobal("location", new URL("https://example.org/demo#/bags/1/edit"));
      expect((await load(store)).page.view).toBe("Edit bag");
      vi.stubGlobal("location", new URL("https://example.org/demo#/settings/prices"));
      const pricesScreen = await load(store);
      expect(pricesScreen.page.view).toBe("Settings");
      if (pricesScreen.page.view === "Settings") expect(pricesScreen.page.prices).not.toBeNull();

      // When price_tracking is turned off, /settings/prices returns an empty prices payload without querying pricing tables.
      await store.write((db) =>
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'price_tracking', '0')")
          .bind(OWNER_ID)
          .run(),
      );
      const prepareSpy = vi.spyOn(store.db, "prepare");
      const offScreen = await load(store);
      expect(offScreen.page.view).toBe("Settings");
      if (offScreen.page.view === "Settings") {
        expect(offScreen.page.prices).toEqual({
          subscriptions: [],
          orders: [],
          subscriptionBoxes: [],
          sellers: [],
          hasMoreOrders: false,
          nextOrdersCursor: null,
          hasPricedBags: false,
        });
      }
      const executedSqls = prepareSpy.mock.calls.map(([sql]) => String(sql));
      expect(executedSqls.some((sql) => /\bFROM (orders|subscriptions|sellers)\b/i.test(sql))).toBe(false);
      prepareSpy.mockRestore();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps route loaders, Rewind report code, and action definitions out of static imports in demo entry modules", async () => {
    const [loadSource, actionsSource, demoSource] = await Promise.all([
      readFile("src/demo/load.ts", "utf8"),
      readFile("src/demo/actions.ts", "utf8"),
      readFile("src/demo/Demo.svelte", "utf8"),
    ]);

    const staticImports = (source: string) =>
      [...source.matchAll(/^\s*import\s+(?!type\s).*?from\s+["']([^"']+)["'];?$/gm)].map((m) => m[1]);

    const loadStatic = staticImports(loadSource);
    for (const forbidden of [
      "../views/Queue",
      "../views/AddBag",
      "../views/History",
      "../views/Board",
      "../views/Detail",
      "../views/Stats",
      "../views/Rewind",
      "../views/Prices",
      "../components/bags/types",
      "../lib/db/bags",
      "../lib/db/options",
      "../lib/db/rest",
      "../lib/db/pricing",
      "../lib/rewind",
    ]) {
      expect(loadStatic).not.toContain(forbidden);
    }

    const demoStatic = staticImports(demoSource);
    expect(demoStatic).not.toContain("../lib/rewind");

    const actionsStatic = staticImports(actionsSource);
    expect(actionsStatic).not.toContain("../actions/definitions");
  });

  it("bypasses /demo# rewriting for public routes in route() and navigate() while keeping demo routes hashed", async () => {
    const assign = vi.fn();
    const replace = vi.fn();
    vi.stubGlobal("location", {
      pathname: "/demo",
      hash: "#/",
      origin: "https://example.org",
      assign,
      replace,
    });
    try {
      vi.resetModules();
      vi.doMock("astro:actions", () => ({ actions: {} }));
      const { demo, navigate, route } = await import("../src/lib/client");
      expect(demo).toBe(true);

      for (const publicPath of [
        "/help",
        "/help/",
        "/help/getting-started",
        "/help/getting-started#rest",
        "/help?q=roast",
        "/changelog",
        "/changelog/",
        "/changelog#release-2026-04-01",
        "/changelog?from=toast#release-2026-04-01",
        "/privacy",
        "/terms",
      ]) {
        expect(route(publicPath)).toBe(publicPath);
      }

      for (const appPath of [
        "/",
        "/all",
        "/board",
        "/stats",
        "/bags/1",
        "/add",
        "/orders/1?from=%2Fbags%2F1",
        "/settings/general",
        "/rewind",
        "/helper",
        "/changelog/extra",
        "/help/../../bags/1",
      ]) {
        expect(route(appPath)).toBe(`/demo#${appPath}`);
      }

      expect(route("/demo#/all")).toBe("/demo#/all");
      expect(route("https://example.org/help")).toBe("https://example.org/help");

      navigate("/help");
      expect(assign).toHaveBeenLastCalledWith("/help");
      navigate("/changelog#release-2026-04-01");
      expect(assign).toHaveBeenLastCalledWith("/changelog#release-2026-04-01");
      navigate("/changelog", { history: "replace" });
      expect(replace).toHaveBeenLastCalledWith("/changelog");
      navigate("/all");
      expect(assign).toHaveBeenLastCalledWith("/demo#/all");
    } finally {
      vi.doUnmock("astro:actions");
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });

  it("redirects public documentation hashes and normalizes unknown hashes to /demo#/ in load()", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const replaceState = vi.fn();
    vi.stubGlobal("history", { state: null, replaceState });
    try {
      const store = await open();
      for (const [hash, expected] of [
        ["#/help", "/help"],
        ["#/help/", "/help"],
        ["#/help/getting-started", "/help/getting-started"],
        ["#/help/getting-started#rest", "/help/getting-started#rest"],
        ["#/changelog", "/changelog"],
        ["#/changelog#release-2026-04-01", "/changelog#release-2026-04-01"],
        ["#/privacy", "/privacy"],
        ["#/terms", "/terms"],
      ] as const) {
        const replace = vi.fn();
        vi.stubGlobal("location", {
          origin: "https://example.org",
          pathname: "/demo",
          hash,
          replace,
        });
        const screen = await load(store);
        expect(screen.page.view).toBe("Redirect");
        expect(replace).toHaveBeenCalledWith(expected);
        expect(replaceState).not.toHaveBeenCalled();
      }

      for (const unknownHash of ["#/does-not-exist", "#/does-not-exist?foo=bar", "#//evil.com/help"]) {
        replaceState.mockClear();
        const replace = vi.fn();
        vi.stubGlobal("location", {
          origin: "https://example.org",
          pathname: "/demo",
          hash: unknownHash,
          replace,
        });
        const screen = await load(store);
        expect(replace).not.toHaveBeenCalled();
        expect(replaceState).toHaveBeenCalledWith(null, "", "/demo#/");
        expect(screen.path).toBe("/");
        expect(screen.search).toBe("");
        expect(screen.page.view).toBe("Queue");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps /demo#/rewind in-route with structured eligibility states when disabled or insufficient history", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const replaceState = vi.fn();
    vi.stubGlobal("history", { state: null, replaceState });
    vi.stubGlobal("location", {
      origin: "https://example.org",
      pathname: "/demo",
      hash: "#/rewind",
      replace: vi.fn(),
    });
    try {
      const store = await open();
      const { updateSettings } = await import("../src/lib/db/stats");

      // Disabled -> stays on /rewind with disabled status and rewindOn: false
      await store.write((db) => updateSettings(db, OWNER_ID, { rewind_enabled: false }));
      const disabled = await load(store);
      expect(replaceState).not.toHaveBeenCalled();
      expect(disabled.path).toBe("/rewind");
      expect(disabled.rewindOn).toBe(false);
      expect(disabled.page).toEqual({ view: "Rewind", status: "disabled" });

      // Enabled, but roast dates cleared -> insufficient_history with null daysRemaining
      await store.write(async (db) => {
        await updateSettings(db, OWNER_ID, { rewind_enabled: true });
        await db.prepare("UPDATE bags SET roast_date = NULL WHERE user_id = ?").bind(OWNER_ID).run();
      });
      const noDates = await load(store);
      expect(replaceState).not.toHaveBeenCalled();
      expect(noDates.path).toBe("/rewind");
      expect(noDates.rewindOn).toBe(false);
      expect(noDates.page).toEqual({
        view: "Rewind",
        status: "insufficient_history",
        firstRoast: null,
        daysRemaining: null,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns deletedId from demo bags.delete and restores the bag, tags, freezes, and notes", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const store = await open();
      const { definitions } = await import("../src/actions/definitions");
      const { addNote, listNotes } = await import("../src/lib/db/notes");
      const { getBag, freezeBag } = await import("../src/lib/db/bags");
      const { restoreBag } = await import("../src/lib/db/trash");

      const created = await store.write(async (db) => {
        const bag = await createBag(
          db,
          OWNER_ID,
          bagCreate.parse({
            name: "Colombia Pink Bourbon",
            roaster: "Sey",
            origin: "Colombia",
            state: "open",
            tasting_notes: ["Jasmine", "Peach"],
          }),
          "2026-12-13",
        );
        await freezeBag(db, OWNER_ID, bag.id, "2026-12-13");
        await addNote(db, OWNER_ID, bag.id, "Sweet and floral");
        return bag;
      });

      const ctx = {
        db: store.db,
        userId: OWNER_ID,
        today: () => "2026-12-13",
        images: {
          scrape: async () => ({ ok: false as const, reason: "n/a" }),
          listUrls: async () => ({ ok: false as const, reason: "n/a" }),
          storeFromUrl: async () => ({ ok: false as const, reason: "n/a" }),
          remove: async () => {},
        },
      };

      const res = await store.write((db) => definitions.bags.delete.handler({ id: created.id }, { ...ctx, db }));
      expect(res).toEqual({ ok: true, deletedId: expect.any(Number) });
      expect(res.deletedId).toBeGreaterThan(0);
      await expect(getBag(store.db, OWNER_ID, created.id, "2026-12-13")).rejects.toThrow("not found");

      await store.write((db) => definitions.bags.restore.handler({ id: res.deletedId }, { ...ctx, db }));

      const restored = await getBag(store.db, OWNER_ID, created.id, "2026-12-13");
      expect(restored.name).toBe("Colombia Pink Bourbon");
      expect(restored.tasting_notes.map((t) => t.name)).toEqual(["Jasmine", "Peach"]);
      expect(restored.freezes).toHaveLength(1);
      expect((await listNotes(store.db, OWNER_ID, created.id)).map((n) => n.body)).toEqual(["Sweet and floral"]);

      // Second restore is idempotent and fails with NOT_FOUND without duplicating rows.
      await expect(restoreBag(store.db, OWNER_ID, res.deletedId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      const matching = (await listBags(store.db, OWNER_ID, {}, "2026-12-13")).filter(
        (b) => b.name === "Colombia Pink Bourbon",
      );
      expect(matching).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forwards ?year= and #spending on /stats and ?seller= on /settings/prices in demo hash routing", async () => {
    await init();
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const store = await open();
      vi.stubGlobal("history", { state: null, replaceState: vi.fn() });

      vi.stubGlobal("location", { hash: "#/stats?year=2024#spending", origin: "https://offroast.app" });
      const statsScreen = await load(store);
      expect(statsScreen.path).toBe("/stats");
      expect(statsScreen.hash).toBe("#spending");
      expect(statsScreen.page.view).toBe("Stats");
      if (statsScreen.page.view === "Stats") {
        expect(statsScreen.page.data.spend?.year).toBe("2024");
      }

      vi.stubGlobal("location", { hash: "#/settings/prices?seller=Sey%20Coffee", origin: "https://offroast.app" });
      const pricesScreen = await load(store);
      expect(pricesScreen.path).toBe("/settings/prices");
      expect(pricesScreen.page.view).toBe("Settings");
      if (pricesScreen.page.view === "Settings") {
        expect(pricesScreen.page.initialSeller).toBe("Sey Coffee");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("compiles sql-wasm.wasm once per page load and shares the compiled module with the seed worker", async () => {
    const wasmBytes = await readFile("node_modules/sql.js/dist/sql-wasm.wasm");
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array(wasmBytes), {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        }),
    );
    const compileStreamingSpy = vi.spyOn(WebAssembly, "compileStreaming");
    const compileSpy = vi.spyOn(WebAssembly, "compile");
    const postedModules: WebAssembly.Module[] = [];
    let workerCount = 0;

    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("location", new URL("https://example.org/demo"));
    vi.stubGlobal("fetch", fetchMock);

    const { initWithWasmModule } = await import("../src/demo/wasm");
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: ErrorEvent) => void) | null = null;
        constructor() {
          workerCount += 1;
        }
        postMessage(data: { today: string; module?: WebAssembly.Module; wasm?: string }) {
          expect(data.module).toBeInstanceOf(WebAssembly.Module);
          expect(data.wasm).toBeUndefined();
          postedModules.push(data.module!);
          void initWithWasmModule(data.module!).then((SQL) => {
            const sql = new SQL.Database();
            populate(sql, data.today);
            const bytes = sql.export();
            sql.close();
            this.onmessage?.({ data: bytes } as MessageEvent);
          });
        }
        terminate() {}
      },
    );

    try {
      const { open: openFresh } = await import("../src/demo/database");
      const first = await openFresh();
      expect(first.seededToday).toBeDefined();
      expect(await listBags(first.db, OWNER_ID, {}, first.seededToday!)).toHaveLength(96);

      // Restarting reuses the same compiled module without recompiling.
      await first.restart();

      // Reopening with a saved snapshot skips the worker and reuses the compiled module.
      const second = await openFresh();
      expect(second.seededToday).toBeUndefined();
      expect(await listBags(second.db, OWNER_ID, {}, first.seededToday!)).toHaveLength(96);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(compileStreamingSpy.mock.calls.length + compileSpy.mock.calls.length).toBe(1);
      expect(workerCount).toBe(2);
      expect(postedModules).toHaveLength(2);
      expect(postedModules[0]).toBe(postedModules[1]);
    } finally {
      compileStreamingSpy.mockRestore();
      compileSpy.mockRestore();
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });

  it("falls back to WebAssembly.compile when compileStreaming is unavailable and to main-thread seeding when worker postMessage fails", async () => {
    const wasmBytes = await readFile("node_modules/sql.js/dist/sql-wasm.wasm");
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array(wasmBytes), {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        }),
    );
    const origCompileStreaming = WebAssembly.compileStreaming;
    const compileSpy = vi.spyOn(WebAssembly, "compile");
    const terminate = vi.fn();

    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("location", new URL("https://example.org/demo"));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(WebAssembly, "compileStreaming", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: ErrorEvent) => void) | null = null;
        postMessage() {
          throw new DOMException("Clone failed", "DataCloneError");
        }
        terminate = terminate;
      },
    );

    try {
      const { open: openFresh } = await import("../src/demo/database");
      const store = await openFresh();
      expect(store.seededToday).toBeDefined();
      expect(await listBags(store.db, OWNER_ID, {}, store.seededToday!)).toHaveLength(96);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(compileSpy).toHaveBeenCalledTimes(1);
      expect(terminate).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(WebAssembly, "compileStreaming", {
        value: origCompileStreaming,
        configurable: true,
        writable: true,
      });
      compileSpy.mockRestore();
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });

  it("skips all UPDATE statements on a returning open() when demo images are current", async () => {
    const statements: string[] = [];
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.doMock("sql.js", async (importOriginal) => {
      const actual = await importOriginal<typeof import("sql.js")>();
      const wrappedInit = async (config?: Parameters<typeof actual.default>[0]) => {
        const SQL = await actual.default(config);
        class TrackedDatabase extends SQL.Database {
          override run(sql: string, params?: Parameters<typeof SQL.Database.prototype.run>[1]) {
            statements.push(sql);
            return super.run(sql, params);
          }
          override exec(sql: string, params?: Parameters<typeof SQL.Database.prototype.exec>[1]) {
            statements.push(sql);
            return super.exec(sql, params);
          }
          override prepare(sql: string, params?: Parameters<typeof SQL.Database.prototype.prepare>[1]) {
            statements.push(sql);
            return super.prepare(sql, params);
          }
        }
        return { ...SQL, Database: TrackedDatabase };
      };
      return { ...actual, default: wrappedInit };
    });

    try {
      const { open: openFresh } = await import("../src/demo/database");
      const first = await openFresh();
      expect(first.seededToday).toBeDefined();

      statements.length = 0;
      const returning = await openFresh();
      expect(returning.seededToday).toBeUndefined();
      expect(statements.filter((sql) => /\bUPDATE\b/i.test(sql))).toEqual([]);
      expect(statements.filter((sql) => /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql))).toEqual([]);
      expect(statements.filter((sql) => /SELECT DISTINCT image_key FROM (bags|deleted_bags)/.test(sql))).toHaveLength(
        2,
      );
    } finally {
      vi.doUnmock("sql.js");
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });

  it("batches legacy image updates in one transaction and rolls back on failure", async () => {
    const runs: string[] = [];
    const prepares: string[] = [];
    let failOnUpdate = false;
    let freedUpdateStatements = 0;

    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.doMock("sql.js", async (importOriginal) => {
      const actual = await importOriginal<typeof import("sql.js")>();
      const wrappedInit = async (config?: Parameters<typeof actual.default>[0]) => {
        const SQL = await actual.default(config);
        class TrackedDatabase extends SQL.Database {
          override run(sql: string, params?: Parameters<typeof SQL.Database.prototype.run>[1]) {
            runs.push(sql);
            return super.run(sql, params);
          }
          override prepare(sql: string, params?: Parameters<typeof SQL.Database.prototype.prepare>[1]) {
            prepares.push(sql);
            const stmt = super.prepare(sql, params);
            if (/^UPDATE (bags|deleted_bags) SET image_key = \? WHERE image_key = \?$/.test(sql)) {
              const origRun = stmt.run.bind(stmt);
              const origFree = stmt.free.bind(stmt);
              stmt.run = (values) => {
                if (failOnUpdate) throw new Error("simulated update failure");
                return origRun(values);
              };
              stmt.free = () => {
                freedUpdateStatements += 1;
                return origFree();
              };
            }
            return stmt;
          }
        }
        return { ...SQL, Database: TrackedDatabase };
      };
      return { ...actual, default: wrappedInit };
    });

    const file = (name: string) => `images/bags/${name}.webp`;
    try {
      const { open: openFresh } = await import("../src/demo/database");
      const first = await openFresh();
      await first.write(async (db) => {
        await db.prepare("UPDATE bags SET image_key = ? WHERE id = 1").bind(file("1-79abf5b8e265")).run();
        await db.prepare("UPDATE bags SET image_key = ? WHERE id = 4").bind(file("4-acf3eaff145d")).run();
        await db.prepare("UPDATE bags SET image_key = ? WHERE id = 13").bind(file("13-9bd4610356b9")).run();
        await deleteBag(db, OWNER_ID, 13);
      });

      runs.length = 0;
      prepares.length = 0;
      freedUpdateStatements = 0;

      const migrated = await openFresh();
      expect(migrated.seededToday).toBeUndefined();
      expect(runs.filter((sql) => sql === "BEGIN")).toHaveLength(1);
      expect(runs.filter((sql) => sql === "COMMIT")).toHaveLength(1);
      expect(runs.filter((sql) => sql === "ROLLBACK")).toHaveLength(0);
      expect(prepares).toEqual([
        "UPDATE bags SET image_key = ? WHERE image_key = ?",
        "UPDATE deleted_bags SET image_key = ? WHERE image_key = ?",
      ]);
      expect(freedUpdateStatements).toBe(2);
      expect(await migrated.db.prepare("SELECT image_key FROM bags WHERE id = 1").first()).toEqual({
        image_key: file(REPLACED_IMAGES["1-79abf5b8e265"]),
      });
      expect(await migrated.db.prepare("SELECT image_key FROM deleted_bags").first()).toEqual({
        image_key: file(REPLACED_IMAGES["13-9bd4610356b9"]),
      });

      // Verify rollback and statement cleanup when an update throws.
      runs.length = 0;
      prepares.length = 0;
      freedUpdateStatements = 0;
      failOnUpdate = true;

      await expect(openFresh()).rejects.toThrow("simulated update failure");
      expect(runs.filter((sql) => sql === "BEGIN")).toHaveLength(1);
      expect(runs.filter((sql) => sql === "COMMIT")).toHaveLength(0);
      expect(runs.filter((sql) => sql === "ROLLBACK")).toHaveLength(1);
      expect(freedUpdateStatements).toBe(1);
    } finally {
      vi.doUnmock("sql.js");
      vi.resetModules();
      vi.unstubAllGlobals();
    }
  });
});
