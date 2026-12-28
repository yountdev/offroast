import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBag } from "../src/lib/db/bags";
import type { ExportFile } from "../src/lib/db/export";
import { OWNER_ID } from "../src/lib/auth/users";
import { bagCreate } from "../src/shared/schemas";
import { makeApiContext, makeSession, makeStaleSession } from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({}) as { DB: D1Database });
vi.mock("cloudflare:workers", () => ({ env }));

import { GET } from "../src/pages/api/export";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  await d1.reset();
});

describe("GET /api/export", () => {
  it("returns 403 when the session is stale", async () => {
    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/export",
      session: makeStaleSession(),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Sign in again to export your data.");
  });

  it.each([
    ["from=not-a-date", 'Use a YYYY-MM-DD date for "from".'],
    ["to=2026-13-40", 'Use a YYYY-MM-DD date for "to".'],
    ["scoped=1", "Pick at least one thing to export."],
    ["from=2026-12-10&to=2026-12-01", "The start date is after the end date."],
  ])("returns 400 for invalid query %s", async (query, expectedMessage) => {
    const { ctx } = makeApiContext({
      url: `https://coffee.example.com/api/export?${query}`,
      session: makeSession(),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe(expectedMessage);
  });

  it("returns 200 with a full JSON export and Content-Disposition attachment header", async () => {
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Ethiopia Guji", state: "open", roast_date: "2026-12-01" }),
      "2026-12-05",
    );

    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/export",
      session: makeSession({ timeZone: "UTC" }),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="offroast-\d{4}-\d{2}-\d{2}\.json"$/);

    const body = (await res.json()) as ExportFile;
    expect(body.format).toBe("offroast");
    expect(body.version).toBe(1);
    expect(body.partial).toBeUndefined();
    expect(body.bags).toHaveLength(1);
    expect(body.bags?.[0]).toMatchObject({ name: "Ethiopia Guji", state: "open" });
    expect(body.settings).toBeDefined();
  });

  it("returns 200 with a partial JSON export and -partial filename for scoped filters", async () => {
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Open Bag", state: "open", roast_date: "2026-12-02" }),
      "2026-12-05",
    );
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Sealed Bag", state: "sealed", roast_date: "2026-11-01" }),
      "2026-12-05",
    );

    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/export?scoped=1&include=bags&state=open&from=2026-12-01&to=2026-12-10",
      session: makeSession({ timeZone: "UTC" }),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="offroast-\d{4}-\d{2}-\d{2}-partial\.json"$/,
    );

    const body = (await res.json()) as ExportFile;
    expect(body.partial).toBe(true);
    expect(body.bags).toHaveLength(1);
    expect(body.bags?.[0]).toMatchObject({ name: "Open Bag" });
    expect(body.settings).toBeUndefined();
  });
});
