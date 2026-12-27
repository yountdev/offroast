import { cleanup, render, screen } from "@testing-library/svelte";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { OWNER_ID } from "../../src/lib/auth/users";
import { createBag } from "../../src/lib/db/bags";
import { bagCreate } from "../../src/shared/schemas";
import { loadHistory } from "../../src/views/History";
import History from "../../src/views/History.svelte";
import { localD1 } from "../helpers/d1";

const TODAY = "2026-12-25";
let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
afterEach(cleanup);

it("keeps old links to Tea working, and ignores a family it doesn't know", async () => {
  for (const [name, note] of [
    ["Tea bag", "Black tea"],
    ["Herb bag", "Basil"],
    ["Fruit bag", "Peach"],
  ])
    await createBag(d1.db, OWNER_ID, bagCreate.parse({ name, tasting_notes: [note] }), TODAY);
  await d1.db.prepare("UPDATE tags SET family = 'blue' WHERE name = 'Black tea'").run();
  const open = async (search: string) => {
    cleanup();
    render(History, { data: await loadHistory(d1.db, OWNER_ID, TODAY, search), search });
    return ["Tea bag", "Herb bag", "Fruit bag"].filter((name) => screen.queryAllByText(name).length);
  };
  expect(await open("?family=blue")).toEqual(["Tea bag", "Herb bag"]);
  expect(await open("?family=teal")).toEqual(["Tea bag", "Herb bag", "Fruit bag"]);
});
