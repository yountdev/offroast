import { pickerLists } from "../components/bags/types";
import { getBag, type Bag } from "../lib/db/bags";
import { DbError } from "../lib/db/errors";
import { listOptions } from "../lib/db/options";
import { bagPrice, orderChoices } from "../lib/db/pricing";
import { getRestConfig } from "../lib/db/rest";
import { getSettings } from "../lib/db/stats";
import { bagImageSrc } from "../lib/ui";

export async function loadDetail(db: D1Database, today: string, idParam: string, image: (bag: Bag) => string | null = bagImageSrc) {
  const id = Number(idParam);
  const valid = Number.isInteger(id) && id > 0;
  const [found, lists, restConfig, settings] = valid
    ? await Promise.all([
        getBag(db, id, today).catch((err) => {
          if (err instanceof DbError && err.code === "NOT_FOUND") return null;
          throw err;
        }),
        listOptions(db).then(pickerLists),
        getRestConfig(db),
        getSettings(db),
      ])
    : [null, null, null, null];
  const bag: Bag | null = found;
  const priced = Boolean(bag && settings?.price_tracking);
  const [price, pricing] = priced
    ? await Promise.all([bagPrice(db, bag!.id), orderChoices(db, today, bag!.order_id)])
    : [null, null];

  const imgSrc = bag ? image(bag) : null;
  return { bag, lists: bag ? lists : null, restConfig: bag ? restConfig : null, settings, today, imgSrc, price, pricing, agtron: Boolean(settings?.agtron_enabled), roastLevel: Boolean(settings?.show_roast_level), coffeeName: settings ? settings.coffee_name_enabled : true };
}

export type DetailData = Omit<Awaited<ReturnType<typeof loadDetail>>, "settings">;
