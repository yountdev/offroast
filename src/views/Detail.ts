import { pickerLists } from "../components/bags/types";
import { loadCollection, type Bag } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";
import { bagPrice, orderChoices } from "../lib/db/pricing";
import { bagImageSrc } from "../lib/ui";

export async function loadDetail(db: D1Database, today: string, idParam: string, image: (bag: Bag) => string | null = bagImageSrc) {
  const id = Number(idParam);
  const valid = Number.isInteger(id) && id > 0;
  const [collection, lists] = valid
    ? await Promise.all([loadCollection(db, today, { id }), listOptions(db).then(pickerLists)])
    : [null, null];
  const bag = collection?.bags[0] ?? null;
  const settings = collection?.settings ?? null;
  const restConfig = collection?.restConfig ?? null;
  const priced = Boolean(bag && settings?.price_tracking);
  const [price, pricing] = priced
    ? await Promise.all([bagPrice(db, bag!.id), orderChoices(db, today, bag!.order_id)])
    : [null, null];

  const imgSrc = bag ? image(bag) : null;
  return { bag, lists: bag ? lists : null, restConfig: bag ? restConfig : null, settings, today, imgSrc, price, pricing, agtron: Boolean(settings?.agtron_enabled), roastLevel: Boolean(settings?.show_roast_level), coffeeName: settings ? settings.coffee_name_enabled : true };
}

export type DetailData = Omit<Awaited<ReturnType<typeof loadDetail>>, "settings">;
