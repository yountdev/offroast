import { pickerLists } from "../components/bags/types";
import { lastRoastDate } from "../lib/db/bags";
import { listPickerOptions } from "../lib/db/options";
import { orderChoices } from "../lib/db/pricing";
import { getSettingsAndRest } from "../lib/db/rest";
import { addDays } from "../shared/dates";

export async function loadAddBag(db: D1Database, userId: number, today: string, searchParams: URLSearchParams) {
  const since = addDays(today, -60);
  const orderParam = Number(searchParams.get("order"));
  const requestedOrder = Number.isInteger(orderParam) && orderParam > 0 ? orderParam : null;
  const [pickerOptions, { settings, rest }, latestRoastDate] = await Promise.all([
    listPickerOptions(db, userId),
    getSettingsAndRest(db, userId),
    lastRoastDate(db, userId, { since }),
  ]);
  const lists = pickerLists(pickerOptions);
  const presets = pickerOptions.weight_presets;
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
