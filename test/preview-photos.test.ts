import { afterEach, expect, test, vi } from "vitest";
import { dataContext } from "../src/lib/data-context";

vi.mock("../src/lib/limits", () => ({ beforeScrape: async () => {} }));

const PAGE = "https://shop.example/bag";
const db = {} as D1Database;
const lookups = {
  scrape: () => images().scrape(db, 1, 1, PAGE),
  listUrls: () => images().listUrls(PAGE),
  storeFromUrl: () => images().storeFromUrl(db, 1, 1, PAGE, null),
};
const images = () => dataContext({ DB: db, BACKUPS: {} as R2Bucket }, 1).images;

function setUp(built: boolean) {
  const fetch = vi.fn(async (_url: string) => new Response("Not here", { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("__DEMO_PREVIEW__", built ? { pr: "7", sha: "abc1234" } : null);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

test.each(Object.entries(lookups))(
  "a preview never fetches a page for %s, and a normal build does",
  async (_name, lookUp) => {
    const blocked = setUp(true);
    await expect(lookUp()).rejects.toThrow("Previews can't look up photos.");
    expect(blocked).not.toHaveBeenCalled();

    const allowed = setUp(false);
    await lookUp().catch(() => {});
    expect(allowed.mock.calls[0]?.[0]).toBe(PAGE);
  },
);
