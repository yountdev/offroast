import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createBag, updateBagForAction } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { listOptions } from "../src/lib/db/options";
import { bagCreate } from "../src/shared/schemas";
import { loadStats } from "../src/views/Stats";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const TODAY = "2026-12-10";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(db(), OWNER_ID, bag, TODAY);
};

it("saves, edits and clears region, producer and farm", async () => {
  const bag = await add({ origin: "Ecuador", region: " Loja ", producer: "Juan Peña", farm: "Hacienda La Papaya" });
  expect(bag).toMatchObject({ region: "Loja", producer: "Juan Peña", farm: "Hacienda La Papaya" });

  const { bag: edited } = await updateBagForAction(db(), OWNER_ID, { id: bag.id, farm: "Yacuri", region: null }, TODAY);
  expect(edited).toMatchObject({ region: null, producer: "Juan Peña", farm: "Yacuri" });
  expect((await add({})).producer).toBeNull();
});

it("suggests earlier values once each, with regions tied to their origin", async () => {
  await add({ origin: "Ecuador", region: "Loja", producer: "Juan Peña" });
  await add({ origin: "Ecuador", region: "Loja", producer: "Juan Peña" });
  await add({ origin: "Ecuador", region: "loja", producer: "juan peña", farm: "Finca La Toronja" });
  await add({ origin: "Colombia", region: "Huila" });
  await add({ producer: "Ñame Coop" });
  await add({ producer: "ñame coop" });

  const options = await listOptions(db(), OWNER_ID);
  expect(options.producers).toEqual([
    { name: "Juan Peña", bags: 3 },
    { name: "Ñame Coop", bags: 2 },
  ]);
  expect(options.farms).toEqual([{ name: "Finca La Toronja", bags: 1 }]);
  expect(options.regions).toEqual([
    { name: "Huila", origin: "Colombia", bags: 1 },
    { name: "Loja", origin: "Ecuador", bags: 3 },
  ]);
});

it("counts regions and producers for stats and includes them in exports", async () => {
  await add({ origin: "Kenya", region: "Kirinyaga", producer: "New Ngariama FCS" });
  await add({ origin: "Kenya", region: "Kirinyaga" });
  await add({ origin: "Kenya", region: "Nyeri" });
  await add({ origin: "Honduras", region: "Santa Barbara" });
  await add({ origin: "Colombia", region: "santa barbara" });

  const { stats } = await loadStats(db(), OWNER_ID, TODAY);
  expect(stats.regions.map(({ name, origin, bags, label }) => [name, origin, bags, label])).toEqual([
    ["Kirinyaga", "Kenya", 2, "Kirinyaga"],
    ["Nyeri", "Kenya", 1, "Nyeri"],
    ["Santa Barbara", "Honduras", 1, "Santa Barbara, Honduras"],
    ["santa barbara", "Colombia", 1, "santa barbara, Colombia"],
  ]);
  expect(stats.producers).toEqual([{ name: "New Ngariama FCS", bags: 1 }]);
  expect((await buildExport(db(), OWNER_ID)).bags?.[0]).toMatchObject({
    region: "Kirinyaga",
    producer: "New Ngariama FCS",
    farm: null,
  });
});

it("merges null-origin regions and breaks case-variant ties in favor of capitals", async () => {
  await add({ region: "tarrazu", producer: "la lia", farm: "finca el puente" });
  await add({ region: "Tarrazu", producer: "La Lia", farm: "Finca El Puente" });
  await add({ origin: "Costa Rica", region: "tarrazu" });
  await add({ origin: "Costa Rica", region: "Tarrazu" });

  const options = await listOptions(db(), OWNER_ID);
  expect(options.producers).toEqual([{ name: "La Lia", bags: 2 }]);
  expect(options.farms).toEqual([{ name: "Finca El Puente", bags: 2 }]);
  expect(options.regions).toEqual([
    { name: "Tarrazu", origin: null, bags: 2 },
    { name: "Tarrazu", origin: "Costa Rica", bags: 2 },
  ]);

  const { stats } = await loadStats(db(), OWNER_ID, TODAY);
  expect(stats.producers).toEqual([{ name: "La Lia", bags: 2 }]);
  expect(stats.regions).toEqual([
    { name: "Tarrazu", origin_id: null, origin: null, bags: 2, label: "Tarrazu" },
    { name: "Tarrazu", origin_id: expect.any(Number), origin: "Costa Rica", bags: 2, label: "Tarrazu, Costa Rica" },
  ]);
});
