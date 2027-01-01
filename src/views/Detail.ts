import { pickerLists } from "../components/bags/types";
import { loadCollection, type Bag } from "../lib/db/bags";
import { DbError } from "../lib/db/errors";
import { listNotes } from "../lib/db/notes";
import { listPickerOptions } from "../lib/db/options";
import { bagPrice, orderChoices } from "../lib/db/pricing";
import { bagImageSrc } from "../lib/ui";
import { DEFAULT_CURRENCY } from "../shared/cost";
import { DEFAULT_WEIGHT_PRESETS } from "../shared/weights";

function parseBagId(idParam: string): number | null {
  const id = Number(idParam);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function loadBag(db: D1Database, userId: number, today: string, id: number | null) {
  const collection = id !== null ? await loadCollection(db, userId, today, { id }) : null;
  const bag = collection?.bags[0] ?? null;
  return {
    bag,
    settings: collection?.settings ?? null,
    restConfig: bag ? (collection?.restConfig ?? null) : null,
  };
}

export async function loadDetail(
  db: D1Database,
  userId: number,
  today: string,
  idParam: string,
  image: (bag: Bag) => string | null = bagImageSrc,
  timeZone?: string,
) {
  const id = parseBagId(idParam);
  const [{ bag, settings, restConfig }, notes] = await Promise.all([
    loadBag(db, userId, today, id),
    id !== null
      ? listNotes(db, userId, id).catch((err) => {
          if (err instanceof DbError && err.code === "NOT_FOUND") return [];
          throw err;
        })
      : Promise.resolve([]),
  ]);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const price =
    bag && settings?.price_tracking && bag.order_id !== null
      ? await bagPrice(db, userId, bag.id, bag.order_id, currency)
      : null;
  const imgSrc = bag ? image(bag) : null;
  return {
    bag,
    restConfig,
    settings,
    today,
    timeZone,
    imgSrc,
    price,
    currency,
    notes: bag ? notes : [],
    agtron: Boolean(settings?.agtron_enabled),
    roastLevel: Boolean(settings?.show_roast_level),
    coffeeName: settings ? settings.coffee_name_enabled : true,
  };
}

export type DetailData = Omit<Awaited<ReturnType<typeof loadDetail>>, "settings">;

export async function loadEditBag(
  db: D1Database,
  userId: number,
  today: string,
  idParam: string,
  image: (bag: Bag) => string | null = bagImageSrc,
) {
  const id = parseBagId(idParam);
  const [{ bag, settings, restConfig }, pickerOptions] = await Promise.all([
    loadBag(db, userId, today, id),
    id !== null ? listPickerOptions(db, userId) : Promise.resolve(null),
  ]);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const pricing =
    bag && settings?.price_tracking ? await orderChoices(db, userId, today, bag.order_id, currency) : null;
  const imgSrc = bag ? image(bag) : null;
  return {
    bag,
    lists: bag && pickerOptions ? pickerLists(pickerOptions) : null,
    pricing,
    currency,
    weightPresets: pickerOptions?.weight_presets ?? DEFAULT_WEIGHT_PRESETS,
    settings,
    today,
    imgSrc,
    agtron: Boolean(settings?.agtron_enabled),
    coffeeName: settings ? settings.coffee_name_enabled : true,
    rest: Boolean(restConfig?.enabled),
  };
}
