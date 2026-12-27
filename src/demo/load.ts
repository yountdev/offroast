import { hasRewindHistory, isRewindSeason } from "../lib/rewind";
import { loadQueue } from "../views/Queue";
import { loadHistory } from "../views/History";
import { loadBoard } from "../views/Board";
import { loadDetail, loadEditBag } from "../views/Detail";
import { loadStats } from "../views/Stats";
import { pickerLists } from "../components/bags/types";
import { LIST_PAGES, type ListKey } from "../components/settings/pages";
import { lastRoastDate } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";
import { getRestConfig } from "../lib/db/rest";
import { getSettings, rewindAvailable, rewindReady } from "../lib/db/stats";
import { loadRewind } from "../views/Rewind";
import { OWNER_ID } from "../lib/auth/users";
import { addDays, localToday } from "../shared/dates";
import type { open } from "./database";
import { loadOrderPage, loadPrices } from "../views/Prices";
import { orderChoices } from "../lib/db/pricing";

const MOVED: Record<string, string> = {
  "/roasters": "/stats",
  "/settings": "/settings/general",
  "/settings/account": "/settings/general",
};

export async function load(store: Awaited<ReturnType<typeof open>>) {
  const url = new URL(location.hash.slice(1) || "/", location.origin);
  const { search } = url;
  const path = MOVED[url.pathname] ?? url.pathname;
  if (path !== url.pathname) history.replaceState(history.state, "", `/demo#${path}`);
  const { db } = store;
  const today = localToday();
  const season = isRewindSeason(today);
  let savedSettings: ReturnType<typeof getSettings> | undefined;
  const readSettings = () => savedSettings ??= getSettings(db, OWNER_ID);
  let eligibility: ReturnType<typeof rewindReady> | undefined;
  const ready = () => eligibility ??= rewindReady(db, OWNER_ID, today);
  async function page() {
    if (path === "/all") return { view: "History", data: await loadHistory(db, OWNER_ID, today, search) } as const;
    if (path === "/board") return { view: "Board", data: await loadBoard(db, OWNER_ID, today) } as const;
    if (path === "/stats") return { view: "Stats", data: await loadStats(db, OWNER_ID, today) } as const;
    const editing = /^\/bags\/([^/]+)\/edit$/.exec(path);
    if (editing) return { view: "Edit bag", data: await loadEditBag(db, OWNER_ID, today, editing[1]) } as const;
    if (path.startsWith("/bags/")) return { view: "Bag", data: await loadDetail(db, OWNER_ID, today, path.slice(6), store.image) } as const;
    if (path === "/") return { view: "Queue", data: await loadQueue(db, OWNER_ID, today) } as const;
    const settings = await readSettings();
    if (path.startsWith("/orders/") && settings.price_tracking) return { view: "Order", data: await loadOrderPage(db, OWNER_ID, path.slice(8)) } as const;
    if (path === "/add") {
      const order = Number(url.searchParams.get("order"));
      const fromOrder = settings.price_tracking && Number.isInteger(order) && order > 0 ? order : null;
      const pricing = settings.price_tracking ? await orderChoices(db, OWNER_ID, today, fromOrder) : null;
      const known = fromOrder !== null && pricing?.orders.some((o) => o.id === fromOrder) ? fromOrder : null;
      return {
        view: "Add a bag",
        lists: pickerLists(await listOptions(db, OWNER_ID)),
        rest: (await getRestConfig(db, OWNER_ID)).enabled,
        lastRoastDate: await lastRoastDate(db, OWNER_ID, { orderId: known, since: addDays(today, -60) }),
        pricing,
        fromOrder: known,
        roaster: known ? url.searchParams.get("roaster") : null,
      } as const;
    }
    if (path.startsWith("/settings")) {
      const list = (Object.keys(LIST_PAGES) as ListKey[]).find((k) => LIST_PAGES[k].href === path);
      const prices = path === "/settings/prices" ? await loadPrices(db, OWNER_ID) : null;
      return { view: "Settings", list, prices, rest: await getRestConfig(db, OWNER_ID), options: await listOptions(db, OWNER_ID) } as const;
    }
    if (path === "/rewind" && settings.rewind_enabled && await ready()) {
      const { report, spend } = await loadRewind(db, OWNER_ID, today, url.searchParams.get("year"), settings.weekly_grams, settings.price_tracking, settings.coffee_name_enabled);
      return { view: "Rewind", report, spend } as const;
    }
    return { view: "Queue", data: await loadQueue(db, OWNER_ID, today) } as const;
  }
  const screen = await page();
  const settings = ("data" in screen && screen.view !== "Order" ? screen.data?.settings : null) ?? await readSettings();
  let rewindOn = screen.view === "Rewind";
  if (screen.view === "Settings") rewindOn = await ready();
  else if (screen.view === "Stats") rewindOn = screen.data.showRewind;
  else if (season && !rewindOn) {
    if (screen.view === "History") {
      rewindOn = settings.rewind_enabled && hasRewindHistory(screen.data.firstRoast, today);
    } else {
      const bags = screen.view === "Board" ? screen.data.bags : null;
      rewindOn = await rewindAvailable(db, OWNER_ID, settings, today, bags);
    }
  }
  return { path, search, today, settings, rewindOn, page: screen };
}
