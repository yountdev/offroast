import { pickerLists } from "../components/bags/types";
import { loadCollection, type Bag } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";
import { bagPrice, orderChoices } from "../lib/db/pricing";
import { bagImageSrc } from "../lib/ui";

async function loadBag(db: D1Database, today: string, idParam: string) {
  const id = Number(idParam);
  const collection = Number.isInteger(id) && id > 0 ? await loadCollection(db, today, { id }) : null;
  const bag = collection?.bags[0] ?? null;
  return {
    bag,
    settings: collection?.settings ?? null,
    restConfig: bag ? (collection?.restConfig ?? null) : null,
  };
}

export async function loadDetail(db: D1Database, today: string, idParam: string, image: (bag: Bag) => string | null = bagImageSrc) {
  const { bag, settings, restConfig } = await loadBag(db, today, idParam);
  const price = bag && settings?.price_tracking ? await bagPrice(db, bag.id) : null;
  const imgSrc = bag ? image(bag) : null;
  return { bag, restConfig, settings, today, imgSrc, price, agtron: Boolean(settings?.agtron_enabled), roastLevel: Boolean(settings?.show_roast_level), coffeeName: settings ? settings.coffee_name_enabled : true };
}

export type DetailData = Omit<Awaited<ReturnType<typeof loadDetail>>, "settings">;

export async function loadEditBag(db: D1Database, today: string, idParam: string) {
  const { bag, settings, restConfig } = await loadBag(db, today, idParam);
  const [lists, pricing] = bag
    ? await Promise.all([listOptions(db).then(pickerLists), settings?.price_tracking ? orderChoices(db, today, bag.order_id) : null])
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
