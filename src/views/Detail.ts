import { pickerLists } from "../components/bags/types";
import { loadCollection, type Bag } from "../lib/db/bags";
import { listNotes } from "../lib/db/notes";
import { listOptions } from "../lib/db/options";
import { bagPrice, orderChoices } from "../lib/db/pricing";
import { bagImageSrc } from "../lib/ui";

async function loadBag(db: D1Database, userId: number, today: string, idParam: string) {
  const id = Number(idParam);
  const collection = Number.isInteger(id) && id > 0 ? await loadCollection(db, userId, today, { id }) : null;
  const bag = collection?.bags[0] ?? null;
  return {
    bag,
    settings: collection?.settings ?? null,
    restConfig: bag ? (collection?.restConfig ?? null) : null,
  };
}

export async function loadDetail(db: D1Database, userId: number, today: string, idParam: string, image: (bag: Bag) => string | null = bagImageSrc, timeZone?: string) {
  const { bag, settings, restConfig } = await loadBag(db, userId, today, idParam);
  const [price, notes] = bag ? await Promise.all([settings?.price_tracking ? bagPrice(db, userId, bag.id) : null, listNotes(db, userId, bag.id)]) : [null, []];
  const imgSrc = bag ? image(bag) : null;
  return { bag, restConfig, settings, today, timeZone, imgSrc, price, notes, agtron: Boolean(settings?.agtron_enabled), roastLevel: Boolean(settings?.show_roast_level), coffeeName: settings ? settings.coffee_name_enabled : true };
}

export type DetailData = Omit<Awaited<ReturnType<typeof loadDetail>>, "settings">;

export async function loadEditBag(db: D1Database, userId: number, today: string, idParam: string) {
  const { bag, settings, restConfig } = await loadBag(db, userId, today, idParam);
  const [lists, pricing] = bag
    ? await Promise.all([listOptions(db, userId).then(pickerLists), settings?.price_tracking ? orderChoices(db, userId, today, bag.order_id) : null])
    : [null, null];
  return {
    bag,
    lists,
    pricing,
    settings,
    today,
    agtron: Boolean(settings?.agtron_enabled),
    coffeeName: settings ? settings.coffee_name_enabled : true,
    rest: Boolean(restConfig?.enabled),
  };
}
