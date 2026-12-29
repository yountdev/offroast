import type { APIContext } from "astro";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { HELP_TOPICS } from "../../src/components/help/topics";
import { SETTINGS_HOME } from "../../src/components/nav/links";
import { createBearerSession } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";
import { createBag } from "../../src/lib/db/bags";
import { createOrder, createSubscription } from "../../src/lib/db/pricing";
import { updateSettings } from "../../src/lib/db/stats";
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

let d1: LocalD1;
let container: Awaited<ReturnType<typeof createSvelteContainer>>;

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

describe("D1-backed AstroContainer SSR routes", () => {
  test("queue.astro renders seeded bags from D1", async () => {
    await seedBag({ name: "Pink Bourbon", roaster: "Hydrangea", state: "open" });
    const res = await renderPage(container, "../../src/pages/queue.astro", { url: "/queue" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Queue / Off Roast</title>");
    expect(html).toContain("Pink Bourbon");
    expect(html).toContain("Hydrangea");
  });

  test("all.astro renders history and filters by query string", async () => {
    await seedBag({ name: "Worka Sakaro", roaster: "Sey Coffee" });
    await seedBag({ name: "El Paraiso", roaster: "Dak Coffee" });

    const res = await renderPage(container, "../../src/pages/all.astro", { url: "/all?q=Worka" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>History / Off Roast</title>");
    expect(html).toContain("Worka Sakaro");
  });

  test("board.astro renders seeded bags across board columns", async () => {
    await seedBag({ name: "Board Sealed Bag", state: "sealed" });
    await seedBag({ name: "Board Open Bag", state: "open" });

    const res = await renderPage(container, "../../src/pages/board.astro", { url: "/board" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Board / Off Roast</title>");
    expect(html).toContain("Board Sealed Bag");
    expect(html).toContain("Board Open Bag");
  });

  test("bags/[id]/index.astro renders 200 for existing bag and 404 for missing bag", async () => {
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
  });

  test("bags/[id]/edit.astro renders 200 for existing bag and 404 for missing bag", async () => {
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
  });

  test("orders/[id].astro redirects when price_tracking is off, returns 404 for missing order, and 200 for seeded order", async () => {
    const route = "../../src/pages/orders/[id].astro";

    const offRes = await renderPage(container, route, {
      url: "/orders/1",
      params: { id: "1" },
    });
    expect(offRes.status).toBe(302);
    expect(offRes.headers.get("location")).toBe("/settings/prices");

    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });

    const missingRes = await renderPage(container, route, {
      url: "/orders/999999",
      params: { id: "999999" },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Order not found");

    const order = await seedOrder({ seller: "Shoebox", total_cents: 5200 });
    const okRes = await renderPage(container, route, {
      url: `/orders/${order.id}?from=/settings/prices`,
      params: { id: String(order.id) },
    });
    expect(okRes.status).toBe(200);
    const okHtml = await okRes.text();
    expect(okHtml).toContain("Shoebox");

    // Seed 100 unlinked bags and verify zero unlinked bags or <option> elements appear in SSR HTML.
    await d1.db.batch(
      Array.from({ length: 100 }, (_, i) =>
        d1.db
          .prepare("INSERT INTO bags (user_id, name, amount_g, roast_date) VALUES (?, ?, 250, '2026-11-01')")
          .bind(OWNER_ID, `Unlinked SSR Bag ${i}`),
      ),
    );
    const openOrderRes = await renderPage(container, route, {
      url: `/orders/${order.id}`,
      params: { id: String(order.id) },
    });
    expect(openOrderRes.status).toBe(200);
    const openOrderHtml = await openOrderRes.text();
    expect(openOrderHtml).toContain("Attach existing bag");
    expect(openOrderHtml).not.toContain("Unlinked SSR Bag");
    expect(openOrderHtml).not.toContain("<option");

    // Completed subscription box hides the attach control and still includes zero unlinked bags in SSR HTML.
    const sub = await createSubscription(d1.db, OWNER_ID, {
      seller: "Shoebox",
      bags_per_box: 1,
      price_cents: 3000,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const boxBag = await seedBag({
      name: "Box Coffee",
      roaster: "Shoebox",
      order: {
        kind: "new",
        seller: null,
        subscription_id: sub.id,
        ordered_on: "2026-12-05",
        total_cents: 3000,
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
      },
    });
    const fullBoxRes = await renderPage(container, route, {
      url: `/orders/${boxBag.order_id}`,
      params: { id: String(boxBag.order_id) },
    });
    expect(fullBoxRes.status).toBe(200);
    const fullBoxHtml = await fullBoxRes.text();
    expect(fullBoxHtml).toContain("Box Coffee");
    expect(fullBoxHtml).not.toContain("Attach existing bag");
    expect(fullBoxHtml).not.toContain("Unlinked SSR Bag");
    expect(fullBoxHtml).not.toContain("<option");
  });

  test("stats.astro renders D1 stats and spending summary", async () => {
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

  test("settings/general.astro renders general settings from D1", async () => {
    const res = await renderPage(container, "../../src/pages/settings/general.astro", { url: "/settings/general" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>General settings / Off Roast</title>");
  });

  test("settings/index.astro renders noscript redirect to SETTINGS_HOME", async () => {
    const res = await renderPage(container, "../../src/pages/settings/index.astro", { url: "/settings" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Settings / Off Roast</title>");
    expect(html).toContain(`0;url=${SETTINGS_HOME}`);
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
    expect(privacyHtml).toContain("December 25, 2026");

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
