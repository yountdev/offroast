import type { APIContext } from "astro";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { HELP_TOPICS } from "../../src/components/help/topics";
import { recordEvent } from "../../src/lib/auth/events";
import { createBearerSession } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";
import { createBag } from "../../src/lib/db/bags";
import { createOrder } from "../../src/lib/db/pricing";
import { setRestEnabled } from "../../src/lib/db/rest";
import { updateSettings } from "../../src/lib/db/stats";
import { deleteBag } from "../../src/lib/db/trash";
import { bagCreate, orderCreate } from "../../src/shared/schemas";
import {
  createSvelteContainer,
  type LocalD1,
  makeSession,
  renderPage,
  settleWorkersWork,
  startD1Workers,
} from "./d1-container";

vi.mock("cloudflare:workers", async () => (await import("./d1-container")).cloudflareWorkers);

const TODAY = "2026-12-20";
const OTHER_USER_ID = 2;

let d1: LocalD1;
let container: Awaited<ReturnType<typeof createSvelteContainer>>;

async function seedSecondUser() {
  await d1.db
    .prepare(
      `INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at)
       VALUES (?, 'other@example.com', CAST('other' AS BLOB), 'UTC', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    )
    .bind(OTHER_USER_ID)
    .run();
}

async function seedBag(fields: Record<string, unknown> = {}) {
  const { today: _today, ...bag } = bagCreate.parse({
    name: "Worka Sakaro",
    roaster: "Sey Coffee",
    origin: "Ethiopia",
    roast_date: "2026-12-10",
    amount_g: 250,
    ...fields,
  });
  return createBag(d1.db, OWNER_ID, bag, TODAY);
}

async function seedOrder(fields: Record<string, unknown> = {}) {
  const order = orderCreate.parse({
    seller: "Sey Coffee",
    ordered_on: "2026-12-10",
    total_cents: 4800,
    ...fields,
  });
  return createOrder(d1.db, OWNER_ID, order);
}

beforeAll(async () => {
  d1 = await startD1Workers();
  container = await createSvelteContainer();
}, 60_000);

afterAll(async () => {
  await settleWorkersWork();
  await d1?.dispose();
});

beforeEach(async () => {
  await d1.reset();
  await d1.db.batch([
    d1.db.prepare("DELETE FROM devices"),
    d1.db.prepare("DELETE FROM sessions"),
    d1.db.prepare("DELETE FROM login_tokens"),
  ]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("D1-backed AstroContainer SSR routes", () => {
  test("queue.astro renders empty state and seeded bags from D1", async () => {
    const emptyRes = await renderPage(container, "../../src/pages/queue.astro", { url: "/queue" });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.text()).toContain("<title>Queue / Off Roast</title>");

    await seedBag({ name: "Pink Bourbon", roaster: "Hydrangea", state: "open" });
    const res = await renderPage(container, "../../src/pages/queue.astro", { url: "/queue" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Queue / Off Roast</title>");
    expect(html).toContain("Pink Bourbon");
    expect(html).toContain("Hydrangea");
  });

  test("all.astro renders empty state, seeded history, and filters by query string", async () => {
    const emptyRes = await renderPage(container, "../../src/pages/all.astro", { url: "/all" });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.text()).toContain("<title>History / Off Roast</title>");

    await seedBag({ name: "Worka Sakaro", roaster: "Sey Coffee" });
    await seedBag({ name: "El Paraiso", roaster: "Dak Coffee" });

    const res = await renderPage(container, "../../src/pages/all.astro", { url: "/all?q=Worka" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>History / Off Roast</title>");
    expect(html).toContain("Worka Sakaro");
    const dialogTag = html.match(/<dialog\b[^>]*id="history-filters"[^>]*>/)?.[0];
    expect(dialogTag).toBeDefined();
    expect(dialogTag).toContain('role="generic"');
    expect(dialogTag).toContain('data-sheet-labelledby="history-filters-title"');
    expect(dialogTag).not.toContain("aria-labelledby=");
  });

  test("board.astro renders empty state and seeded bags across board columns", async () => {
    const emptyRes = await renderPage(container, "../../src/pages/board.astro", { url: "/board" });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.text()).toContain("<title>Board / Off Roast</title>");

    await seedBag({ name: "Board Sealed Bag", state: "sealed" });
    await seedBag({ name: "Board Open Bag", state: "open" });

    const res = await renderPage(container, "../../src/pages/board.astro", { url: "/board" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Board / Off Roast</title>");
    expect(html).toContain("Board Sealed Bag");
    expect(html).toContain("Board Open Bag");
  });

  test("bags/[id]/index.astro renders 200 for owner and 404 for missing, cross-user, and non-numeric IDs", async () => {
    await seedSecondUser();
    const bag = await seedBag({ name: "La Palma Gesha", roaster: "April" });
    const route = "../../src/pages/bags/[id]/index.astro";

    const okRes = await renderPage(container, route, {
      url: `/bags/${bag.id}`,
      params: { id: String(bag.id) },
    });
    expect(okRes.status).toBe(200);
    const okHtml = await okRes.text();
    expect(okHtml).toContain("La Palma Gesha");
    expect(okHtml).toContain("April");

    const missingRes = await renderPage(container, route, {
      url: "/bags/999999",
      params: { id: "999999" },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Not found");

    const crossUserRes = await renderPage(container, route, {
      url: `/bags/${bag.id}`,
      params: { id: String(bag.id) },
      session: makeSession({ userId: OTHER_USER_ID }),
    });
    expect(crossUserRes.status).toBe(404);
    const crossUserHtml = await crossUserRes.text();
    expect(crossUserHtml).toContain("Not found");
    expect(crossUserHtml).not.toContain("La Palma Gesha");

    const nonNumericRes = await renderPage(container, route, {
      url: "/bags/not-a-number",
      params: { id: "not-a-number" },
    });
    expect(nonNumericRes.status).toBe(404);
    expect(await nonNumericRes.text()).toContain("Not found");
  });

  test("bags/[id]/edit.astro renders 200 for owner and 404 for missing, cross-user, and non-numeric IDs", async () => {
    await seedSecondUser();
    const bag = await seedBag({ name: "Finca Takesi", roaster: "Tim Wendelboe" });
    const route = "../../src/pages/bags/[id]/edit.astro";

    const okRes = await renderPage(container, route, {
      url: `/bags/${bag.id}/edit`,
      params: { id: String(bag.id) },
    });
    expect(okRes.status).toBe(200);
    const okHtml = await okRes.text();
    expect(okHtml).toContain("<title>Edit bag / Off Roast</title>");
    expect(okHtml).toContain("Finca Takesi");

    const missingRes = await renderPage(container, route, {
      url: "/bags/999999/edit",
      params: { id: "999999" },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Bag not found");

    const crossUserRes = await renderPage(container, route, {
      url: `/bags/${bag.id}/edit`,
      params: { id: String(bag.id) },
      session: makeSession({ userId: OTHER_USER_ID }),
    });
    expect(crossUserRes.status).toBe(404);
    const crossUserHtml = await crossUserRes.text();
    expect(crossUserHtml).toContain("Bag not found");
    expect(crossUserHtml).not.toContain("Finca Takesi");

    const nonNumericRes = await renderPage(container, route, {
      url: "/bags/not-a-number/edit",
      params: { id: "not-a-number" },
    });
    expect(nonNumericRes.status).toBe(404);
    expect(await nonNumericRes.text()).toContain("Bag not found");
  });

  test("orders/[id].astro redirects when price_tracking is off, returns 404 for missing/cross-user/non-numeric IDs, and 200 for owner", async () => {
    await seedSecondUser();
    const route = "../../src/pages/orders/[id].astro";

    const offRes = await renderPage(container, route, {
      url: "/orders/1",
      params: { id: "1" },
    });
    expect(offRes.status).toBe(302);
    expect(offRes.headers.get("location")).toBe("/settings/prices");

    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await updateSettings(d1.db, OTHER_USER_ID, { price_tracking: true });

    const missingRes = await renderPage(container, route, {
      url: "/orders/999999",
      params: { id: "999999" },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Order not found");

    const nonNumericRes = await renderPage(container, route, {
      url: "/orders/not-a-number",
      params: { id: "not-a-number" },
    });
    expect(nonNumericRes.status).toBe(404);
    expect(await nonNumericRes.text()).toContain("Order not found");

    const order = await seedOrder({ seller: "Shoebox", total_cents: 5200 });
    await seedBag({ name: "Loose Lot", roaster: "La Cabra" });
    const okRes = await renderPage(container, route, {
      url: `/orders/${order.id}?from=/settings/prices`,
      params: { id: String(order.id) },
    });
    expect(okRes.status).toBe(200);
    const okHtml = await okRes.text();
    expect(okHtml).toContain("Shoebox");
    expect(okHtml).toContain("Loose Lot");
    expect(okHtml).toContain("<option");

    const crossUserRes = await renderPage(container, route, {
      url: `/orders/${order.id}`,
      params: { id: String(order.id) },
      session: makeSession({ userId: OTHER_USER_ID }),
    });
    expect(crossUserRes.status).toBe(404);
    const crossUserHtml = await crossUserRes.text();
    expect(crossUserHtml).toContain("Order not found");
    expect(crossUserHtml).not.toContain("Shoebox");
  });

  test("stats.astro renders empty state and seeded D1 stats and spending summary", async () => {
    const emptyRes = await renderPage(container, "../../src/pages/stats.astro", { url: "/stats" });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.text()).toContain("<title>Stats / Off Roast</title>");

    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await seedBag({ name: "Chelbesa", roaster: "Sey Coffee", origin: "Ethiopia" });
    await seedOrder({ seller: "Sey Coffee", ordered_on: "2026-06-15", total_cents: 4200 });

    const res = await renderPage(container, "../../src/pages/stats.astro", { url: "/stats?year=2026" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Stats / Off Roast</title>");
    expect(html).toContain("Spending in 2026");
    expect(html).toContain("Sey Coffee");
  });

  test("add.astro renders from D1 across price_tracking and rest_enabled branches", async () => {
    await seedBag({ name: "Worka Sakaro", roaster: "Sey Coffee", origin: "Ethiopia" });
    await seedOrder({ seller: "Shoebox", ordered_on: TODAY, total_cents: 5200 });
    const route = "../../src/pages/add.astro";

    const offRes = await renderPage(container, route, { url: "/add" });
    expect(offRes.status).toBe(200);
    const offHtml = await offRes.text();
    expect(offHtml).toContain("<title>Add bag / Off Roast</title>");
    expect(offHtml).toContain("Add a bag");
    expect(offHtml).not.toContain("Shoebox");

    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await setRestEnabled(d1.db, OWNER_ID, true);

    const onRes = await renderPage(container, route, { url: "/add" });
    expect(onRes.status).toBe(200);
    const onHtml = await onRes.text();
    expect(onHtml).toContain("<title>Add bag / Off Roast</title>");
    expect(onHtml).toContain("Shoebox");
  });

  test("rewind.astro renders insufficient history, disabled, and ready states against D1", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    const route = "../../src/pages/rewind.astro";

    const lockedRes = await renderPage(container, route, { url: "/rewind" });
    expect(lockedRes.status).toBe(200);
    const lockedHtml = await lockedRes.text();
    expect(lockedHtml).toContain("<title>Rewind / Off Roast</title>");
    expect(lockedHtml).toContain("Rewind unlocks after 30 full days of roasts");
    expect(lockedHtml).toContain("Add a bag with a roast date to start the clock");

    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: false });
    const disabledRes = await renderPage(container, route, { url: "/rewind" });
    expect(disabledRes.status).toBe(200);
    const disabledHtml = await disabledRes.text();
    expect(disabledHtml).toContain("Yearly Rewind is turned off");
    expect(disabledHtml).toContain("/settings/app#rewind");

    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: true, price_tracking: true });
    const order = await seedOrder({ seller: "Sey Coffee", ordered_on: "2026-02-10", total_cents: 3600 });
    await seedBag({
      name: "Chelbesa",
      roaster: "Sey Coffee",
      origin: "Ethiopia",
      state: "empty",
      roast_date: "2026-02-15",
      order_id: order.id,
      item_cents: 2800,
    });

    const readyRes = await renderPage(container, route, { url: "/rewind" });
    expect(readyRes.status).toBe(200);
    const readyHtml = await readyRes.text();
    expect(readyHtml).toContain("<title>Rewind 2026 / Off Roast</title>");
    expect(readyHtml).toContain("Your year on the counter");
    expect(readyHtml).toContain("1 roaster and 1 origin logged across 1 month.");
  });

  test("settings/[list].astro renders seeded lists, reflects rest_enabled, and returns 404 for unknown slugs", async () => {
    await seedBag({ name: "Worka Sakaro", roaster: "Sey Coffee", origin: "Ethiopia" });
    const route = "../../src/pages/settings/[list].astro";

    const roastersOffRes = await renderPage(container, route, {
      url: "/settings/roasters",
      params: { list: "roasters" },
    });
    expect(roastersOffRes.status).toBe(200);
    const roastersOffHtml = await roastersOffRes.text();
    expect(roastersOffHtml).toContain("<title>Roasters settings / Off Roast</title>");
    expect(roastersOffHtml).toContain("Sey Coffee");
    expect(roastersOffHtml).toContain("Turn on rest windows in");

    await setRestEnabled(d1.db, OWNER_ID, true);
    const roastersOnRes = await renderPage(container, route, {
      url: "/settings/roasters",
      params: { list: "roasters" },
    });
    expect(roastersOnRes.status).toBe(200);
    const roastersOnHtml = await roastersOnRes.text();
    expect(roastersOnHtml).toContain("Sey Coffee");
    expect(roastersOnHtml).not.toContain("Turn on rest windows in");

    const originsRes = await renderPage(container, route, {
      url: "/settings/origins",
      params: { list: "origins" },
    });
    expect(originsRes.status).toBe(200);
    const originsHtml = await originsRes.text();
    expect(originsHtml).toContain("<title>Origins settings / Off Roast</title>");
    expect(originsHtml).toContain("Ethiopia");

    const missingRes = await renderPage(container, route, {
      url: "/settings/does-not-exist",
      params: { list: "does-not-exist" },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Page not found");
  });

  test("settings/account.astro renders profile, devices, and recent security activity from D1", async () => {
    await recordEvent(d1.db, OWNER_ID, "signin_passkey", "MacBook Pro");
    const res = await renderPage(container, "../../src/pages/settings/account.astro", { url: "/settings/account" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Account settings / Off Roast</title>");
    expect(html).toContain("owner@example.com");
    expect(html).toContain("Signed in with a passkey");
    expect(html).toContain("MacBook Pro");
  });

  test("settings/data.astro renders export and recently deleted bags from D1", async () => {
    const bag = await seedBag({ name: "Deleted Gesha", roaster: "La Cabra" });
    await deleteBag(d1.db, OWNER_ID, bag.id);

    const res = await renderPage(container, "../../src/pages/settings/data.astro", { url: "/settings/data" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Data / Off Roast</title>");
    expect(html).toContain("Export and import");
    expect(html).toContain("Recently deleted");
    expect(html).toContain("Deleted Gesha");
  });

  test("settings/prices.astro hides orders when price_tracking is off, shows them when on, and forwards ?seller=", async () => {
    await seedOrder({ seller: "Hidden Roaster", ordered_on: "2026-12-01", total_cents: 2400 });
    const route = "../../src/pages/settings/prices.astro";

    const offRes = await renderPage(container, route, { url: "/settings/prices" });
    expect(offRes.status).toBe(200);
    const offHtml = await offRes.text();
    expect(offHtml).toContain("<title>Prices / Off Roast</title>");
    expect(offHtml).not.toContain("Hidden Roaster");

    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    const onRes = await renderPage(container, route, { url: "/settings/prices" });
    expect(onRes.status).toBe(200);
    expect(await onRes.text()).toContain("Hidden Roaster");

    const sellerRes = await renderPage(container, route, { url: "/settings/prices?seller=Sey%20Coffee" });
    expect(sellerRes.status).toBe(200);
    expect(await sellerRes.text()).toContain("Sey Coffee");
  });

  test("settings/rest.astro renders rest window settings across rest_enabled branches", async () => {
    const route = "../../src/pages/settings/rest.astro";

    const offRes = await renderPage(container, route, { url: "/settings/rest" });
    expect(offRes.status).toBe(200);
    expect(await offRes.text()).toContain("<title>Rest windows / Off Roast</title>");

    await setRestEnabled(d1.db, OWNER_ID, true);
    const onRes = await renderPage(container, route, { url: "/settings/rest" });
    expect(onRes.status).toBe(200);
    expect(await onRes.text()).toContain("<title>Rest windows / Off Roast</title>");
  });

  test("roasters.astro redirects 301 to /stats#roasters", async () => {
    const res = await renderPage(container, "../../src/pages/roasters.astro", { url: "/roasters" });
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("/stats#roasters");
  });

  test("tags.astro redirects 302 to /settings/roasters", async () => {
    const res = await renderPage(container, "../../src/pages/tags.astro", { url: "/tags" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/settings/roasters");
  });

  test("closing.astro redirects when not deleting, renders keep option before deadline, and hides it after deadline", async () => {
    const route = "../../src/pages/closing.astro";

    const activeRes = await renderPage(container, route, {
      url: "/closing",
      session: makeSession({ deletingAt: null }),
    });
    expect(activeRes.status).toBe(303);
    expect(activeRes.headers.get("location")).toBe("/");

    const futureDate = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const pendingRes = await renderPage(container, route, {
      url: "/closing",
      session: makeSession({ deletingAt: futureDate }),
    });
    expect(pendingRes.status).toBe(200);
    const pendingHtml = await pendingRes.text();
    expect(pendingHtml).toContain("Account set to be deleted");
    expect(pendingHtml).toContain("Keep my account");

    const pastDate = new Date(Date.now() - 86_400_000).toISOString();
    const expiredRes = await renderPage(container, route, {
      url: "/closing",
      session: makeSession({ deletingAt: pastDate }),
    });
    expect(expiredRes.status).toBe(200);
    const expiredHtml = await expiredRes.text();
    expect(expiredHtml).toContain("Your account is being deleted");
    expect(expiredHtml).not.toContain("Keep my account");
  });

  test("welcome.astro renders for new accounts and redirects 303 once a bag exists", async () => {
    const route = "../../src/pages/welcome.astro";

    const newRes = await renderPage(container, route, { url: "/welcome" });
    expect(newRes.status).toBe(200);
    expect(await newRes.text()).toContain("Your account is ready");

    await seedBag({ name: "First Bag" });
    const startedRes = await renderPage(container, route, { url: "/welcome" });
    expect(startedRes.status).toBe(303);
    expect(startedRes.headers.get("location")).toBe("/");
  });

  test.each([
    ["../../src/pages/settings/bags.astro", "/settings/bags", "Bag settings"],
    ["../../src/pages/settings/app.astro", "/settings/app", "App preferences"],
  ])("%s renders from D1", async (route, url, title) => {
    const res = await renderPage(container, route, { url });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`<title>${title} / Off Roast</title>`);
  });

  test("settings/general.astro keeps old links working", async () => {
    const res = await renderPage(container, "../../src/pages/settings/general.astro", { url: "/settings/general" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("0;url=/settings/bags");
  });

  test("settings/index.astro renders the Settings menu", async () => {
    const res = await renderPage(container, "../../src/pages/settings/index.astro", { url: "/settings" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Settings / Off Roast</title>");
    expect(html).toContain('href="/settings/bags"');
  });

  test("settings/tags.astro redirects to the requested list tab or defaults to roasters", async () => {
    const route = "../../src/pages/settings/tags.astro";

    const defaultRes = await renderPage(container, route, { url: "/settings/tags" });
    expect(defaultRes.status).toBe(302);
    expect(defaultRes.headers.get("location")).toBe("/settings/roasters");

    const originsRes = await renderPage(container, route, { url: "/settings/tags?tab=origins" });
    expect(originsRes.status).toBe(302);
    expect(originsRes.headers.get("location")).toBe("/settings/origins");
  });

  test("privacy.astro and terms.astro render legal pages", async () => {
    const privacyRes = await renderPage(container, "../../src/pages/privacy.astro", {
      url: "/privacy",
      session: null,
    });
    expect(privacyRes.status).toBe(200);
    const privacyHtml = await privacyRes.text();
    expect(privacyHtml).toContain("<title>Privacy / Off Roast</title>");
    expect(privacyHtml).toContain("December 29, 2026");

    const termsRes = await renderPage(container, "../../src/pages/terms.astro", {
      url: "/terms",
      session: null,
    });
    expect(termsRes.status).toBe(200);
    const termsHtml = await termsRes.text();
    expect(termsHtml).toContain("<title>Terms / Off Roast</title>");
    expect(termsHtml).toContain("December 22, 2026");
  });

  test("r/[code].astro renders landing for valid anonymous referral code and redirects otherwise", async () => {
    const route = "../../src/pages/r/[code].astro";

    const validRes = await renderPage(container, route, {
      url: "/r/reddit",
      params: { code: "reddit" },
      session: null,
    });
    expect(validRes.status).toBe(200);
    expect(await validRes.text()).toContain("Off Roast");

    const invalidRes = await renderPage(container, route, {
      url: "/r/INVALID!",
      params: { code: "INVALID!" },
      session: null,
    });
    expect(invalidRes.status).toBe(302);
    expect(invalidRes.headers.get("location")).toBe("/");

    const signedInRes = await renderPage(container, route, {
      url: "/r/reddit",
      params: { code: "reddit" },
      session: makeSession(),
    });
    expect(signedInRes.status).toBe(302);
    expect(signedInRes.headers.get("location")).toBe("/");
  });
});

describe("D1-backed API and content endpoint routes", () => {
  test("api/export.ts enforces recent sign-in, validates options, and exports seeded D1 bags", async () => {
    await seedBag({ name: "Exportable Gesha", roaster: "Sey Coffee" });
    const { GET } = await import("../../src/pages/api/export");

    const staleSession = makeSession({ createdAt: new Date(Date.now() - 30 * 60_000).toISOString() });
    const forbidden = await GET({
      url: new URL("https://offroast.example/api/export"),
      locals: { session: staleSession },
    } as unknown as APIContext);
    expect(forbidden.status).toBe(403);

    const recentSession = makeSession({ createdAt: new Date().toISOString() });
    const badOpts = await GET({
      url: new URL("https://offroast.example/api/export?from=not-a-date"),
      locals: { session: recentSession },
    } as unknown as APIContext);
    expect(badOpts.status).toBe(400);

    const ok = await GET({
      url: new URL("https://offroast.example/api/export"),
      locals: { session: recentSession },
    } as unknown as APIContext);
    expect(ok.status).toBe(200);
    const body = await ok.text();
    expect(body).toContain("Exportable Gesha");
  });

  test("api/v1/[...path].ts serves version, enforces bearer auth, and returns seeded D1 bags", async () => {
    await seedBag({ name: "API V1 Bag", roaster: "April" });
    const { ALL } = await import("../../src/pages/api/v1/[...path]");

    const versionRes = await ALL({
      request: new Request("https://offroast.example/api/v1"),
    } as unknown as APIContext);
    expect(versionRes.status).toBe(200);
    expect(await versionRes.json()).toEqual({ version: 1 });

    const unauthRes = await ALL({
      request: new Request("https://offroast.example/api/v1/bags"),
    } as unknown as APIContext);
    expect(unauthRes.status).toBe(401);

    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "Route Test Client");
    const bagsRes = await ALL({
      request: new Request("https://offroast.example/api/v1/bags", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    } as unknown as APIContext);
    expect(bagsRes.status).toBe(200);
    const payload = (await bagsRes.json()) as { name: string }[];
    expect(payload.some((b) => b.name === "API V1 Bag")).toBe(true);
    await settleWorkersWork();
  });

  test("help/[topic].md.ts generates static paths for all help topics and returns markdown", async () => {
    const { GET, getStaticPaths } = await import("../../src/pages/help/[topic].md");
    const paths = getStaticPaths();
    expect(paths).toHaveLength(HELP_TOPICS.length);

    const first = paths[0];
    const res = await GET({
      props: first.props,
      site: new URL("https://offroast.example"),
      url: new URL(`https://offroast.example/help/${first.params.topic}.md`),
    } as unknown as APIContext<{ topic: (typeof HELP_TOPICS)[number] }>);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await res.text()).toContain(`# ${first.props.topic.title}`);
  });

  test("llms-full.txt.ts returns plain text containing all help topics", async () => {
    const { GET } = await import("../../src/pages/llms-full.txt");
    const res = await GET({
      site: new URL("https://offroast.example"),
      url: new URL("https://offroast.example/llms-full.txt"),
    } as unknown as APIContext);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const text = await res.text();
    expect(text).toContain("# Off Roast help");
    for (const topic of HELP_TOPICS) {
      expect(text).toContain(topic.title);
    }
  });
});
