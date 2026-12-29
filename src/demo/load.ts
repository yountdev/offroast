import { hasRewindHistory, isRewindSeason } from "../lib/rewind-dates";
import { LIST_PAGES, type ListKey } from "../components/settings/pages";
import { getSettings, rewindAvailable, rewindEligibility } from "../lib/db/stats";
import { OWNER_ID } from "../lib/auth/users";
import { safeOrderReturnPath } from "../shared/cost";
import { localToday } from "../shared/dates";
import { isPublicRoute } from "../shared/public-routes";
import type { open } from "./database";

const MOVED: Record<string, string> = {
  "/roasters": "/stats",
  "/settings/account": "/settings/bags",
  "/settings/data": "/settings/bags",
  "/settings/general": "/settings/bags",
};

function parseDemoHash(): URL | null {
  const raw = location.hash.slice(1);
  if (!raw) return new URL("/", location.origin);
  try {
    const parsed = new URL(raw, location.origin);
    return parsed.origin === location.origin ? parsed : null;
  } catch {
    return null;
  }
}

export const DEMO_LOADERS: ReadonlyArray<() => Promise<unknown>> = [
  () => import("../views/Queue"),
  () => import("../views/History"),
  () => import("../views/Board"),
  () => import("../views/Stats"),
  () => import("../views/Detail"),
  () => import("../views/AddBag"),
  () => import("../views/Prices"),
  () => import("../lib/db/rest"),
  () => import("../lib/db/options"),
];

export async function load(store: Awaited<ReturnType<typeof open>>) {
  const url = parseDemoHash();
  let search = url?.search ?? "";
  let path = url ? (MOVED[url.pathname] ?? url.pathname) : "";
  // Only phones stay on the Settings menu.
  if (path === "/settings" && (globalThis.matchMedia?.("(min-width: 48rem)").matches ?? true)) path = "/settings/bags";
  if (url && isPublicRoute(url.pathname)) {
    const targetPath = url.pathname.replace(/\/+$/, "") || "/";
    location.replace(`${targetPath}${url.search}${url.hash}`);
    return {
      path: targetPath,
      search,
      today: "",
      settings: null as never,
      rewindOn: false,
      page: { view: "Redirect" } as const,
    };
  }
  if (url && path !== url.pathname) history.replaceState(history.state, "", `/demo#${path}`);
  const { db } = store;
  const today = localToday();
  const season = isRewindSeason(today);
  let savedSettings: ReturnType<typeof getSettings> | undefined;
  const readSettings = () => (savedSettings ??= getSettings(db, OWNER_ID));
  let eligibility: ReturnType<typeof rewindEligibility> | undefined;
  const getEligibility = () => (eligibility ??= rewindEligibility(db, OWNER_ID, today));
  async function page() {
    if (path === "/all") {
      const { loadHistory } = await import("../views/History");
      return { view: "History", data: await loadHistory(db, OWNER_ID, today, search) } as const;
    }
    if (path === "/board") {
      const { loadBoard } = await import("../views/Board");
      return { view: "Board", data: await loadBoard(db, OWNER_ID, today) } as const;
    }
    if (path === "/stats") {
      const { loadStats } = await import("../views/Stats");
      return {
        view: "Stats",
        data: await loadStats(db, OWNER_ID, today, url?.searchParams.get("year") ?? null),
      } as const;
    }
    const editing = /^\/bags\/([^/]+)\/edit$/.exec(path);
    if (editing) {
      const { loadEditBag } = await import("../views/Detail");
      return { view: "Edit bag", data: await loadEditBag(db, OWNER_ID, today, editing[1], store.image) } as const;
    }
    if (path.startsWith("/bags/")) {
      const { loadDetail } = await import("../views/Detail");
      return { view: "Bag", data: await loadDetail(db, OWNER_ID, today, path.slice(6), store.image) } as const;
    }
    if (path === "/") {
      const { loadQueue } = await import("../views/Queue");
      return { view: "Queue", data: await loadQueue(db, OWNER_ID, today) } as const;
    }
    if (path === "/add") {
      const { loadAddBag } = await import("../views/AddBag");
      return { view: "Add a bag", data: await loadAddBag(db, OWNER_ID, today, url!.searchParams) } as const;
    }
    const settings = await readSettings();
    if (path.startsWith("/orders/") && settings.price_tracking) {
      const { loadOrderPage } = await import("../views/Prices");
      const returnTo = safeOrderReturnPath(url!.searchParams.get("from"));
      return {
        view: "Order",
        data: {
          ...(await loadOrderPage(db, OWNER_ID, path.slice(8), { coffeeNameEnabled: settings.coffee_name_enabled })),
          returnTo,
        },
      } as const;
    }
    if (path.startsWith("/settings")) {
      const list = (Object.keys(LIST_PAGES) as ListKey[]).find((k) => LIST_PAGES[k].href === path);
      const [{ getRestConfig }, { listOptions }, prices] = await Promise.all([
        import("../lib/db/rest"),
        import("../lib/db/options"),
        path === "/settings/prices"
          ? import("../views/Prices").then(({ emptyPrices, loadPrices }) =>
              settings.price_tracking ? loadPrices(db, OWNER_ID, settings.currency) : emptyPrices(),
            )
          : null,
      ]);
      return {
        view: "Settings",
        list,
        prices,
        initialSeller: path === "/settings/prices" ? (url?.searchParams.get("seller")?.trim() ?? "") : "",
        rest: await getRestConfig(db, OWNER_ID),
        options: await listOptions(db, OWNER_ID),
      } as const;
    }
    if (path === "/rewind") {
      if (!settings.rewind_enabled) {
        return { view: "Rewind", status: "disabled" } as const;
      }
      const state = await getEligibility();
      if (!state.ready) {
        return {
          view: "Rewind",
          status: "insufficient_history",
          firstRoast: state.firstRoast,
          daysRemaining: state.daysRemaining,
        } as const;
      }
      const { loadRewind } = await import("../views/Rewind");
      const { report, spend } = await loadRewind(
        db,
        OWNER_ID,
        today,
        url!.searchParams.get("year"),
        settings.weekly_grams,
        settings.price_tracking,
        settings.coffee_name_enabled,
      );
      return { view: "Rewind", status: "ready", report, spend } as const;
    }
    path = "/";
    search = "";
    history.replaceState(history.state, "", "/demo#/");
    const { loadQueue } = await import("../views/Queue");
    return { view: "Queue", data: await loadQueue(db, OWNER_ID, today) } as const;
  }
  const screen = await page();
  const settings =
    ("data" in screen && screen.view !== "Order" ? screen.data?.settings : null) ?? (await readSettings());
  let rewindOn = screen.view === "Rewind" && screen.status === "ready";
  if (screen.view === "Settings") rewindOn = (await getEligibility()).ready;
  else if (screen.view === "Stats") rewindOn = screen.data.showRewind;
  else if (season && screen.view !== "Rewind") {
    if (screen.view === "History") {
      rewindOn = settings.rewind_enabled && hasRewindHistory(screen.data.firstRoast, today);
    } else {
      const bags = screen.view === "Board" ? screen.data.bags : null;
      rewindOn = await rewindAvailable(db, OWNER_ID, settings, today, bags);
    }
  }
  return { path, search, hash: url?.hash ?? "", today, settings, rewindOn, page: screen };
}
