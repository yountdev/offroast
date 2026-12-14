import { loadQueue } from "../views/Queue";
import { loadHistory } from "../views/History";
import { loadBoard } from "../views/Board";
import { loadDetail } from "../views/Detail";
import { loadStats } from "../views/Stats";
import { loadRoasters } from "../views/Roasters";
import { pickerLists } from "../components/bags/types";
import { LIST_PAGES, type ListKey } from "../components/settings/pages";
import { listOptions } from "../lib/db/options";
import { getRestConfig } from "../lib/db/rest";
import { getSettings } from "../lib/db/stats";
import { loadRewind } from "../views/Rewind";
import { localToday } from "../shared/dates";
import type { open } from "./database";
import { bagPrice, listSubscriptions, loadOrder, loadSpend } from "./pricing";

export async function load(store: Awaited<ReturnType<typeof open>>) {
  const url = new URL(location.hash.slice(1) || "/", location.origin);
  const { pathname: path, search } = url;
  const { db } = store;
  const today = localToday();
  const settings = await getSettings(db);
  async function page() {
    if (path === "/all") return { view: "History", data: await loadHistory(db, today) } as const;
    if (path === "/board") return { view: "Board", data: await loadBoard(db, today) } as const;
    if (path === "/stats") return { view: "Stats", data: await loadStats(db, today), spend: await loadSpend(db, today) } as const;
    if (path === "/roasters") return { view: "Roasters", data: await loadRoasters(db, today) } as const;
    if (path.startsWith("/bags/")) {
      const data = await loadDetail(db, today, path.slice(6), store.image);
      return { view: "Bag", data, price: data.bag ? await bagPrice(db, data.bag.id) : null } as const;
    }
    if (path.startsWith("/orders/")) return { view: "Order", order: await loadOrder(db, Number(path.slice(8))) } as const;
    if (path === "/add") return { view: "Add a bag", lists: pickerLists(await listOptions(db)) } as const;
    if (path.startsWith("/settings")) {
      const list = (Object.keys(LIST_PAGES) as ListKey[]).find((k) => LIST_PAGES[k].href === path);
      const subscriptions = path === "/settings/subscriptions" ? await listSubscriptions(db) : null;
      return { view: "Settings", list, subscriptions, rest: await getRestConfig(db), options: await listOptions(db) } as const;
    }
    if (path === "/rewind" && settings.rewind_enabled) {
      const report = await loadRewind(db, today, url.searchParams.get("year"), settings.weekly_grams);
      return { view: "Rewind", report } as const;
    }
    return { view: "Queue", data: await loadQueue(db, today) } as const;
  }
  return { path, search, today, settings, page: await page() };
}
