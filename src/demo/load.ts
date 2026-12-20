import { loadQueue } from "../views/Queue";
import { loadHistory } from "../views/History";
import { loadBoard } from "../views/Board";
import { loadDetail } from "../views/Detail";
import { loadStats } from "../views/Stats";
import { pickerLists } from "../components/bags/types";
import { LIST_PAGES, type ListKey } from "../components/settings/pages";
import { lastRoastDate } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";
import { getRestConfig } from "../lib/db/rest";
import { getSettings, rewindReady } from "../lib/db/stats";
import { loadRewind } from "../views/Rewind";
import { addDays, localToday } from "../shared/dates";
import type { open } from "./database";
import { loadOrderPage, loadPrices } from "../views/Prices";
import { orderChoices } from "../lib/db/pricing";
import { helpTopic } from "../components/help/topics";
import { helpSample, NO_SAMPLE } from "../components/help/example";
import { listOnHand } from "../lib/db/bags";

export async function load(store: Awaited<ReturnType<typeof open>>) {
  const url = new URL(location.hash.slice(1) || "/", location.origin);
  const { search } = url;
  const path = url.pathname === "/roasters" ? "/stats" : url.pathname;
  if (path !== url.pathname) history.replaceState(history.state, "", "/demo#/stats");
  const { db } = store;
  const today = localToday();
  const settings = await getSettings(db);
  const rewindOn = await rewindReady(db, today);
  async function page() {
    if (path === "/all") return { view: "History", data: await loadHistory(db, today) } as const;
    if (path === "/board") return { view: "Board", data: await loadBoard(db, today) } as const;
    if (path === "/stats") return { view: "Stats", data: await loadStats(db, today) } as const;
    if (path.startsWith("/bags/")) return { view: "Bag", data: await loadDetail(db, today, path.slice(6), store.image) } as const;
    if (path.startsWith("/orders/") && settings.price_tracking) return { view: "Order", data: await loadOrderPage(db, path.slice(8)) } as const;
    if (path === "/add") {
      const order = Number(url.searchParams.get("order"));
      const fromOrder = settings.price_tracking && Number.isInteger(order) && order > 0 ? order : null;
      const pricing = settings.price_tracking ? await orderChoices(db, today, fromOrder) : null;
      const known = fromOrder !== null && pricing?.orders.some((o) => o.id === fromOrder) ? fromOrder : null;
      return {
        view: "Add a bag",
        lists: pickerLists(await listOptions(db)),
        rest: (await getRestConfig(db)).enabled,
        lastRoastDate: await lastRoastDate(db, { orderId: known, since: addDays(today, -60) }),
        pricing,
        fromOrder: known,
        roaster: known ? url.searchParams.get("roaster") : null,
      } as const;
    }
    if (path.startsWith("/settings")) {
      const list = (Object.keys(LIST_PAGES) as ListKey[]).find((k) => LIST_PAGES[k].href === path);
      const prices = path === "/settings/prices" ? await loadPrices(db) : null;
      return { view: "Settings", list, prices, rest: await getRestConfig(db), options: await listOptions(db) } as const;
    }
    if (path === "/help" || path.startsWith("/help/")) {
      const slug = path.slice(6).replace(/\/+$/, "");
      const topic = helpTopic(slug);
      let sample = NO_SAMPLE;
      if (topic?.slug === "rest-windows") sample = helpSample(await listOnHand(db, today), await getRestConfig(db));
      if (topic || !slug) return { view: "Help", topic, sample } as const;
    }
    if (path === "/rewind" && settings.rewind_enabled && rewindOn) {
      const { report, spend } = await loadRewind(db, today, url.searchParams.get("year"), settings.weekly_grams, settings.price_tracking);
      return { view: "Rewind", report, spend } as const;
    }
    return { view: "Queue", data: await loadQueue(db, today) } as const;
  }
  return { path, search, today, settings, rewindOn, page: await page() };
}
