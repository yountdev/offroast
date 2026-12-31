<script module lang="ts">
  export function revokeScreenImage({ view, data }: { view: string; data?: object }) {
    if ((view === "Bag" || view === "Edit bag") && data && "imgSrc" in data && typeof data.imgSrc === "string" && data.imgSrc.startsWith("blob:"))
      URL.revokeObjectURL(data.imgSrc);
  }
</script>

<script lang="ts">
  import { showToast } from "../lib/toast";
  import { route } from "../lib/client";
  import { OWNER_ID } from "../lib/auth/users";
  import "../scripts/bag-actions";
  import "../styles/navigation.css";
  import { pageMotion } from "../lib/motion";
  import { initBagRowTags } from "../scripts/bag-row-tags";
  import { initBagTableScroll } from "../scripts/bag-table-scroll";
  import { onMount, tick } from "svelte";
  import { open, reset } from "./database";
  import { SEED_DAY, shiftDates, type QueueSnapshot } from "./snapshot";
  import { rewindAvailable } from "../lib/db/stats";
  import { DEMO_LOADERS, load } from "./load";
  import { connect, loadActionDefinitions } from "./actions";
  import {
    classifyDemoError,
    OFFLINE_SCREEN_ERROR,
    OFFLINE_VIEW_DESCRIPTION,
    OFFLINE_VIEW_TITLE,
    scheduleDemoPreload,
  } from "./preload";
  import { canLeaveDemo } from "../lib/unsaved";
  import { focusElement } from "../lib/focus";
  import { announceInRegion } from "../lib/live-region";
  import { dismissToasts, flushQueuedToast, initToastHost, restoreScroll } from "../lib/toast";
  import Queue from "../views/Queue.svelte";
  import LiveStatus from "../components/LiveStatus.svelte";
  import AppHeader from "../components/nav/AppHeader.svelte";
  import TabBar from "../components/nav/TabBar.svelte";
  import VersionFooter from "../components/nav/VersionFooter.svelte";
  import SettingsNav from "../components/nav/SettingsNav.svelte";
  import { hidesTabBar, mainClass, normalizePath } from "../components/nav/links";
  import { currentPath, initAppNav } from "../scripts/app-nav";
  import { initMobileSheets } from "../scripts/mobile-sheet";
  import { setKeyboardShortcutsEnabled } from "../lib/shortcuts";
  import { safeRemoveByPrefix, safeRemoveItem } from "../lib/storage";
  import { SETTINGS_GROUPS, LIST_PAGES, type SettingsPage } from "../components/settings/pages";
  import { isRewindSeason, rewindYearFor } from "../lib/rewind-dates";
  import { daysBetween, localToday } from "../shared/dates";
  import { DEFAULT_REST_CONFIG } from "../shared/rest-window";
  function loadStylesheet(metaName: string): Promise<void> {
    const href = document.querySelector<HTMLMetaElement>(`meta[name="${metaName}"]`)?.content;
    if (!href || document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = () => resolve();
      link.onerror = () => resolve();
      document.head.appendChild(link);
    });
  }
  // Only the Queue ships with the first load; other screens load when opened.
  const lazy = {
    Board: () => import("../views/Board.svelte"),
    History: () => import("../views/History.svelte"),
    Stats: () => import("../views/Stats.svelte"),
    Detail: () => import("../views/Detail.svelte"),
    OrderPage: () => import("../components/pricing/OrderPage.svelte"),
    PricesSettings: () => import("../components/pricing/PricesSettings.svelte"),
    AddBag: () => import("../components/bags/AddBag.svelte"),
    EditBag: () => import("../components/bags/EditBag.svelte"),
    RewindDeck: async () => {
      const [mod] = await Promise.all([import("../components/RewindDeck.svelte"), loadStylesheet("demo-rewind-css")]);
      return mod;
    },
    RewindUnavailable: () => import("../components/RewindUnavailable.svelte"),
    BagSettings: () => import("../components/settings/BagSettings.svelte"),
    AppSettings: () => import("../components/settings/AppSettings.svelte"),
    ListTabs: () => import("../components/settings/ListTabs.svelte"),
    RestWindowSettings: () => import("../components/rest/RestWindowSettings.svelte"),
    TagManager: () => import("../components/TagManager.svelte"),
    board: () => import("../scripts/board"),
    history: () => import("../scripts/history"),
    chart: () => import("../scripts/chart"),
    chartView: () => import("../scripts/chart-view"),
  };
  type Lazy = typeof lazy;
  type LazyKey = keyof Lazy;
  let mods = $state.raw<{ [K in LazyKey]?: Awaited<ReturnType<Lazy[K]>> }>({});
  async function need(keys: LazyKey[]) {
    const missing = keys.filter((k) => !mods[k]);
    if (!missing.length) return;
    const loaded = await Promise.all(missing.map((k) => lazy[k]()));
    mods = { ...mods, ...Object.fromEntries(missing.map((k, i) => [k, loaded[i]])) };
  }
  function modulesFor({ page, path }: Screen): LazyKey[] {
    switch (page.view) {
      case "Board": return ["Board", "board"];
      case "History": return ["History", "history"];
      case "Stats": return ["Stats", "chart", "chartView"];
      case "Bag": return ["Detail"];
      case "Order": return ["OrderPage"];
      case "Add a bag": return ["AddBag"];
      case "Edit bag": return ["EditBag"];
      case "Rewind": return page.status === "ready" ? ["RewindDeck"] : ["RewindUnavailable"];
      case "Settings":
        if (page.list) return ["TagManager", "ListTabs"];
        if (page.prices) return ["PricesSettings"];
        if (path === "/settings/rest") return ["RestWindowSettings"];
        return path === "/settings/app" ? ["AppSettings"] : path === "/settings/bags" ? ["BagSettings"] : [];
      default: return [];
    }
  }
  const settingsPage = (path: string): SettingsPage | null =>
    Object.values(LIST_PAGES).some((p) => p.href === path) ? "lists" : (SETTINGS_GROUPS.flatMap((g) => g.pages).find((p) => p.href === path)?.key ?? null);
  let {
    preview = null,
  }: { preview?: { pr: string; sha: string } | null } = $props();
  type Screen = Exclude<Awaited<ReturnType<typeof load>>, { page: { view: "Redirect" } }>;
  // Checking page.view inline doesn't narrow the whole screen.
  const isScreen = (next: Awaited<ReturnType<typeof load>>): next is Screen => next.page.view !== "Redirect";
  let screenData = $state.raw<Screen>();
  // True while the first-visit Queue snapshot is on screen and SQLite is still loading.
  let previewing = $state(false);
  const rewindYear = $derived(screenData?.rewindOn && isRewindSeason(screenData.today) ? rewindYearFor(screenData.today) : null);
  const rewindHidden = $derived(
    !screenData?.settings.rewind_enabled || screenData.settings.rewind_dismissed === rewindYear,
  );
  const navPath = $derived(screenData?.path ?? currentPath());
  const hideTabBar = $derived(hidesTabBar(navPath));
  $effect(() => {
    if (screenData) setKeyboardShortcutsEnabled(screenData.settings.keyboard_shortcuts_enabled);
  });
  let error = $state("");
  let mainEl = $state<HTMLElement>();
  let store: Awaited<ReturnType<typeof open>>;
  let version = 0;
  let dispose = () => {};
  let disposed = false;
  let restoredHash: string | undefined;
  let preloadStarted = false;
  let cancelPreload = () => {};
  function startPreload() {
    if (disposed || preloadStarted) return;
    preloadStarted = true;
    const views = Object.values(lazy).filter(
      (loader) => loader !== lazy.RewindDeck && loader !== lazy.RewindUnavailable,
    );
    cancelPreload = scheduleDemoPreload([...DEMO_LOADERS, ...views, loadActionDefinitions]);
  }
  function attach(view: string) {
    const cleanup = view === "Board" ? mods.board!.initBoard() : view === "History" || view === "Queue" ? initBagRowTags() : undefined;
    const tableScroll = view === "History" || view === "Queue" ? initBagTableScroll() : undefined;
    const history = view === "History" ? mods.history!.initHistory() : undefined;
    const donuts = view === "Stats" ? mods.chartView!.initDonuts() : undefined;
    const chart = view === "Stats" ? mods.chart!.initChart() : undefined;
    if (view === "Stats") {
      mods.chartView!.initChartViews();
      mods.chart!.initSectionJumps();
      mods.chart!.initSpendYear();
    }
    return () => {
      cleanup?.();
      tableScroll?.();
      history?.();
      donuts?.();
      chart?.();
    };
  }
  function updateTitle(view: string) {
    document.title = view + (preview ? ` / PR #${preview.pr}` : " / Off Roast demo");
  }
  async function syncBanner() {
    if (preview || !store) return;
    const banner = document.querySelector<HTMLElement>("[data-demo-banner]");
    if (!banner) return;
    const count =
      (await store.db
        .prepare(
          "SELECT count(*) AS n FROM bags b WHERE NOT EXISTS (SELECT 1 FROM sample_bags s WHERE s.id = b.id AND s.created_at = b.created_at)",
        )
        .first<number>("n")) ?? 0;
    const hasAdded = count > 0;
    banner.toggleAttribute("data-has-added", hasAdded);
    const privacy = banner.querySelector<HTMLElement>("[data-demo-privacy]");
    if (privacy) privacy.hidden = hasAdded;
    const counter = banner.querySelector<HTMLElement>("[data-demo-added-count]");
    if (counter) {
      counter.hidden = !hasAdded;
      counter.textContent = `${count} ${count === 1 ? "bag" : "bags"} added`;
    }
    const signup = banner.querySelector<HTMLAnchorElement>("[data-demo-signup]");
    if (signup) signup.textContent = hasAdded ? "Keep your bags" : "Create account";
  }
  async function render(scroll = false) {
    const request = ++version;
    try {
      const next = await load(store);
      if (!isScreen(next)) return;
      await need(modulesFor(next));
      if (request !== version) return;
      await syncBanner();
      if (request !== version) return;
      const previousPath = screenData ? normalizePath(screenData.path) : undefined;
      const nextPath = normalizePath(next.path);
      const routeChanged = previousPath !== undefined && previousPath !== nextPath;
      const typingInHistory =
        screenData?.page.view === "History" &&
        next.page.view === "History" &&
        Boolean(document.activeElement?.matches("form[data-autosubmit] input[type='search']"));
      const swap = async () => {
        dispose();
        previewing = false;
        error = "";
        if (screenData) revokeScreenImage(screenData.page);
        if (routeChanged) dismissToasts();
        screenData = next;
        updateTitle(next.page.view);
        await tick();
        dispose = attach(next.page.view);
        const hashTarget = next.hash ? document.getElementById(next.hash.slice(1)) : null;
        if (hashTarget) hashTarget.scrollIntoView({ behavior: "auto" });
        else if (scroll && !typingInHistory) window.scrollTo(0, 0);
      };
      const motion =
        scroll && !typingInHistory && screenData && !previewing ? pageMotion(screenUrl(screenData), screenUrl(next)) : "none";
      if (motion === "none" || !document.startViewTransition) await swap();
      else await transition(motion === "sidebar", swap);
      if (!typingInHistory) {
        restoreScroll();
        if (scroll) {
          const hashTarget = next.hash ? document.getElementById(next.hash.slice(1)) : null;
          const spendControl =
            next.hash === "#spending" && hashTarget
              ? hashTarget.querySelector<HTMLElement>("[data-spend-years] [aria-current], [data-spend-year]")
              : null;
          focusElement(spendControl ?? hashTarget ?? mainEl);
        }
      } else {
        const message =
          document.querySelector("[data-history-results]")?.getAttribute("data-history-summary")?.trim() ||
          document.querySelector("[data-history-count]")?.textContent?.trim() ||
          "";
        announceInRegion(document.querySelector<HTMLElement>("[data-history-status]"), message, { reannounce: true });
      }
      flushQueuedToast();
    } catch (e) {
      if (request !== version) return;
      const kind = classifyDemoError(e);
      if (kind === "offline" && screenData) {
        previewing = false;
        const failedHash = location.hash;
        const previousHash = screenHash(screenData);
        if (failedHash !== previousHash) {
          restoredHash = previousHash;
          history.replaceState(history.state, "", `/demo${previousHash}`);
        }
        showToast(OFFLINE_VIEW_TITLE, {
          id: "demo-offline-view",
          description: OFFLINE_VIEW_DESCRIPTION,
          error: true,
          action: {
            label: "Retry",
            onClick: () => {
              if (failedHash && failedHash !== location.hash) {
                location.hash = failedHash;
              } else {
                void render(true);
              }
            },
          },
        });
        return;
      }
      if (kind === "offline") {
        error = OFFLINE_SCREEN_ERROR;
        return;
      }
      console.error(e);
      dispose();
      dispose = () => {};
      if (previewing) {
        previewing = false;
        await tick();
      }
      error = "Couldn’t open the demo. Try refreshing the page. If it keeps happening, check that browser storage is enabled.";
    }
  }
  const screenUrl = (screen: Screen) => new URL(screen.path + screen.search, location.origin);
  const screenHash = (screen: Screen) => `#${screen.path}${screen.search}${screen.hash ?? ""}`;
  const sidebarTop = () => document.querySelector("[data-side-nav]")?.getBoundingClientRect().top;
  /** Matches the app: page content swaps instantly while the tab and sidebar markers glide. */
  async function transition(sidebar: boolean, swap: () => Promise<void>) {
    const root = document.documentElement;
    // Scrolled down, the sticky sidebar moves back to its resting place, so it must not be named for the transition.
    sidebar &&= window.scrollY === 0;
    root.toggleAttribute("data-side-motion", sidebar);
    const before = sidebar ? sidebarTop() : undefined;
    const t = document.startViewTransition(async () => {
      await swap();
      // A sticky sidebar jumps when the page returns to the top; the pill then moves with it instead of gliding.
      const after = sidebarTop();
      if (before !== undefined && after !== undefined && Math.abs(after - before) > 1) root.removeAttribute("data-side-motion");
    });
    void t.ready?.catch(() => {});
    void t.finished.finally(() => root.removeAttribute("data-side-motion")).catch(() => {});
    await t.updateCallbackDone;
  }
  const isQueueHash = () => ["", "#", "#/"].includes(location.hash);
  async function showSnapshot() {
    if (!isQueueHash()) return;
    const saved = await import("./queue-snapshot.json")
      .then((m) => m.default as unknown as QueueSnapshot)
      .catch(() => null);
    if (disposed || !saved || !isQueueHash() || screenData || error) return;
    const { today, settings, data } = shiftDates(saved, daysBetween(SEED_DAY, localToday()));
    screenData = { path: "/", search: "", today, settings, page: { view: "Queue", data } } as Screen;
    previewing = true;
    await tick();
    if (previewing) dispose = attach("Queue");
  }
  onMount(() => {
    const disposeNav = initAppNav();
    const disposeSheets = initMobileSheets();
    const disposeToasts = initToastHost();
    const resetButton = document.querySelector<HTMLButtonElement>("[data-demo-reset]")!;
    resetButton.addEventListener("click", restart);
    resetButton.disabled = false;
    void open(showSnapshot)
      .then(async (value) => {
        if (disposed) return;
        store = value;
        connect(store);
        // Only the tab that seeded this database can reuse the rendered sample Queue.
        if (previewing && screenData && store.seededToday === screenData.today && isQueueHash()) {
          const current = screenData;
          const ready = isRewindSeason(current.today) && await rewindAvailable(store.db, OWNER_ID, current.settings, current.today);
          if (screenData !== current || !isQueueHash()) return;
          updateTitle(current.page.view);
          screenData = { ...current, rewindOn: ready };
          previewing = false;
          startPreload();
          return;
        }
        await render();
        if (screenData && !error) startPreload();
      })
      .catch(async (e) => {
        console.error(e);
        if (disposed) return;
        dispose();
        dispose = () => {};
        if (previewing) {
          previewing = false;
          await tick();
        }
        error = "Couldn’t load the sample collection. Try refreshing the page, checking browser storage, or resetting the demo.";
      });
    const change = (event: HashChangeEvent) => {
      const restored = restoredHash;
      restoredHash = undefined;
      if (restored === location.hash) return;
      if (store && canLeaveDemo(event)) void render(true);
    };
    const refresh = () => {
      if (canLeaveDemo()) void render();
    };
    const wide = window.matchMedia?.("(min-width: 48rem)");
    const widen = (event: MediaQueryListEvent) => {
      if (event.matches && store && screenData?.path === "/settings") void render();
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("demo-refresh", refresh);
    wide?.addEventListener?.("change", widen);
    return () => {
      disposed = true;
      version++;
      cancelPreload();
      dispose();
      disposeNav();
      disposeSheets();
      disposeToasts();
      resetButton.removeEventListener("click", restart);
      window.removeEventListener("hashchange", change);
      window.removeEventListener("demo-refresh", refresh);
      wide?.removeEventListener?.("change", widen);
    };
  });
  async function restart() {
    if (!confirm("Reset the demo? This clears your changes and photos in this browser.")) return;
    error = "";
    try {
      if (store) await store.restart();
      else await reset();
      dismissToasts();
      safeRemoveItem("demo:notes-by-family", "local");
      safeRemoveByPrefix("demo:", "session");
      history.replaceState(null, "", "/demo");
      if (!store) location.reload();
      else await render(true);
    } catch {
      if (previewing) {
        previewing = false;
        await tick();
      }
      error = "Couldn’t reset the demo. Try refreshing the page, or check your browser’s storage settings.";
    }
  }
</script>

<AppHeader path={navPath} back={screenData?.page.view === "Bag" || screenData?.page.view === "Edit bag" || screenData?.page.view === "Add a bag"} {rewindYear} {rewindHidden} rewindOnPhones={screenData?.today.slice(5, 7) === "12"} />
<main bind:this={mainEl} id="main-content" tabindex="-1" class={mainClass(navPath)} inert={previewing} aria-busy={previewing}>
  <div class={error ? "my-6 max-w-md space-y-3" : undefined}>
    <LiveStatus
      message={error}
      politeness="alert"
      visibility={error ? "visible" : "sr-only"}
      class={error ? "block m-0 text-body text-ink" : ""}
    />
    {#if error}
      <button type="button" class="btn btn-small btn-quiet" onclick={() => location.reload()}>Refresh page</button>
    {/if}
  </div>
  {#if !error}
    {#if screenData}
    {#key screenData.page.view === "History" ? "History" : screenData.page}
      {const page = $derived(screenData.page)}
      {#if page.view === "Queue"}<Queue data={page.data} search={screenData.search} />
      {:else if page.view === "Board"}{const Board = $derived(mods.Board!.default)}<Board data={page.data} />
      {:else if page.view === "History"}{const History = $derived(mods.History!.default)}<History data={page.data} search={screenData.search} />
      {:else if page.view === "Stats"}{const Stats = $derived(mods.Stats!.default)}<Stats data={page.data} />
      {:else if page.view === "Bag"}{const Detail = $derived(mods.Detail!.default)}<Detail data={page.data} />
      {:else if page.view === "Edit bag"}{const EditBag = $derived(mods.EditBag!.default)}{const { bag, lists, settings: _, ...rest } = $derived(page.data)}
        {#if bag && lists}<EditBag {bag} {lists} {...rest} />{:else}<div class="page-head"><h1 class="page-title">Bag not found</h1></div>{/if}
      {:else if page.view === "Order"}{const OrderPage = $derived(mods.OrderPage!.default)}<OrderPage {...page.data} currency={screenData.settings.currency} today={screenData.today} />
      {:else if page.view === "Add a bag"}{const AddBag = $derived(mods.AddBag!.default)}{const { settings: _, ...rest } = $derived(page.data)}<div class="page-head"><h1 class="page-title">Add a bag</h1></div>
        <AddBag {...rest} />
      {:else if page.view === "Rewind"}
        {#if page.status === "ready"}
          {const RewindDeck = $derived(mods.RewindDeck!.default)}
          <RewindDeck report={page.report} spend={page.spend} currency={screenData.settings.currency} />
        {:else}
          {const RewindUnavailable = $derived(mods.RewindUnavailable!.default)}
          <RewindUnavailable reason={page.status} daysRemaining={page.status === "insufficient_history" ? page.daysRemaining : null} />
        {/if}
      {:else if page.view === "Settings"}
        {const current = $derived(settingsPage(screenData.path))}
        <div class={`page-head ${current ? "max-md:sr-only" : ""}`}><h1 class="page-title">Settings</h1></div>
        <div class="md:grid md:grid-cols-[13.5rem_minmax(0,46rem)] md:items-start md:gap-8 lg:gap-12">
          <SettingsNav page={current} hide={["data", "account"]} values={{ rest: page.rest.enabled ? "On" : "Off", prices: screenData.settings.price_tracking ? "On" : "Off" }} />
          <div class="min-w-0">
            {#if page.list}
              {const meta = $derived(LIST_PAGES[page.list])}
              {const TagManager = $derived(mods.TagManager!.default)}
              {const ListTabs = $derived(mods.ListTabs!.default)}
              <ListTabs list={page.list} />
              <section class="settings-section">
                <h2>{meta.label}</h2>
                <p class="settings-intro">
                  {meta.intro}
                  {#if page.list === "roasters" && !page.rest.enabled}
                    Turn on rest windows in <a href={route("/settings/rest")}>Rest windows</a> to set minimums.
                  {/if}
                </p>
                <TagManager options={page.options} list={page.list} restEnabled={page.rest.enabled} />
              </section>
            {:else if page.prices}{const PricesSettings = $derived(mods.PricesSettings!.default)}<PricesSettings {...page.prices} tracking={screenData.settings.price_tracking} currency={screenData.settings.currency} today={screenData.today} initialSeller={page.initialSeller} />
            {:else if screenData.path === "/settings/rest"}{const RestWindowSettings = $derived(mods.RestWindowSettings!.default)}<RestWindowSettings initial={page.rest} defaults={DEFAULT_REST_CONFIG} />
            {:else if screenData.path === "/settings/app"}{const AppSettings = $derived(mods.AppSettings!.default)}<AppSettings settings={screenData.settings} rewindOn={screenData.rewindOn} />
            {:else if screenData.path === "/settings/bags"}{const BagSettings = $derived(mods.BagSettings!.default)}<BagSettings settings={screenData.settings} />{/if}
          </div>
        </div>
      {/if}
    {/key}
  {:else}<p role="status">Opening the demo…</p>{/if}
  {/if}
</main>
{#if screenData || error}<VersionFooter path={navPath} />{/if}
{#if !hideTabBar}<TabBar path={navPath} />{/if}
<section aria-label="Notifications" data-toast-host>
  <div data-toast-live="polite" role="status" aria-live="polite" aria-atomic="true" class="sr-only"></div>
  <div data-toast-live="assertive" role="alert" aria-live="assertive" aria-atomic="true" class="sr-only"></div>
  <ol data-toast-list></ol>
</section>
