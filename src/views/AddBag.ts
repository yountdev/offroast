import { pickerLists } from "../components/bags/types";
import { lastRoastDate, weightPresets } from "../lib/db/bags";
import { listPickerOptions } from "../lib/db/options";
import { orderChoices } from "../lib/db/pricing";
import { getSettingsAndRest } from "../lib/db/rest";
import { addDays } from "../shared/dates";

export async function loadAddBag(db: D1Database, userId: number, today: string, searchParams: URLSearchParams) {
  const since = addDays(today, -60);
  const orderParam = Number(searchParams.get("order"));
  const requestedOrder = Number.isInteger(orderParam) && orderParam > 0 ? orderParam : null;
  const [lists, { settings, rest }, latestRoastDate, presets] = await Promise.all([
    listPickerOptions(db, userId).then(pickerLists),
    getSettingsAndRest(db, userId),
    lastRoastDate(db, userId, { since }),
    weightPresets(db, userId),
  ]);
  const [pricing, orderRoastDate] = settings.price_tracking
    ? await Promise.all([
        orderChoices(db, userId, today, requestedOrder, settings.currency),
        requestedOrder === null ? null : lastRoastDate(db, userId, { orderId: requestedOrder, since }),
      ])
    : [null, null];
  const known = requestedOrder !== null && pricing?.orders.some((o) => o.id === requestedOrder) ? requestedOrder : null;
  return {
    lists,
    today,
    lastRoastDate: known === null ? latestRoastDate : orderRoastDate,
    pricing,
    currency: settings.currency,
    weightPresets: presets,
    settings,
    agtron: settings.agtron_enabled,
    coffeeName: settings.coffee_name_enabled,
    rest: rest.enabled,
    fromOrder: known,
    roaster: known ? searchParams.get("roaster") : null,
  };
}
