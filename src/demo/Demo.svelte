<script lang="ts">
  import "../scripts/bag-actions";
  import { initBoard } from "../scripts/board";
  import { initHistory } from "../scripts/history";
  import { initChart, initSectionJumps } from "../scripts/chart";
  import { initChartViews, initDonuts } from "../scripts/chart-view";
  import { initRestToggle } from "../scripts/rest-toggle";
  import { initBagRowTags } from "../scripts/bag-row-tags";
  import { onMount, tick } from "svelte";
  import { toast } from "svelte-sonner";
  import { open, reset } from "./database";
  import { load } from "./load";
  import { connect } from "./actions";
  import { canLeaveDemo } from "../lib/unsaved";
  import { flushQueuedToast, restoreScroll } from "../lib/toast";
  import Queue from "../views/Queue.svelte";
  import Board from "../views/Board.svelte";
  import History from "../views/History.svelte";
  import Detail from "../views/Detail.svelte";
  import Stats from "../views/Stats.svelte";
  import OrderPage from "../components/pricing/OrderPage.svelte";
  import PricesSettings from "../components/pricing/PricesSettings.svelte";
  import AddBag from "../components/bags/AddBag.svelte";
  import RewindDeck from "../components/RewindDeck.svelte";
  import HelpPage from "../components/help/HelpPage.svelte";
  import General from "../components/settings/General.svelte";
  import RestWindowSettings from "../components/rest/RestWindowSettings.svelte";
  import TagManager from "../components/TagManager.svelte";
  import Icon from "../components/Icon.svelte";
  import ToastHost from "../components/ToastHost.svelte";
  import AppHeader from "../components/nav/AppHeader.svelte";
  import TabBar from "../components/nav/TabBar.svelte";
  import VersionFooter from "../components/nav/VersionFooter.svelte";
  import SettingsNav from "../components/nav/SettingsNav.svelte";
  import { MAIN_CLASS } from "../components/nav/links";
  import { currentPath, initAppNav } from "../scripts/app-nav";
  import { SETTINGS_GROUPS, LIST_PAGES, type SettingsPage } from "../components/settings/pages";
  import { isRewindSeason, rewindYearFor } from "../lib/rewind";
  import { DEFAULT_REST_CONFIG } from "../shared/rest-window";
  const settingsPage = (path: string): SettingsPage =>
    SETTINGS_GROUPS.flatMap((g) => g.pages).find((p) => p.href === path)?.key ?? "general";
  let { preview = null }: { preview?: { pr: string; sha: string } | null } = $props();
  let screenData = $state.raw<Awaited<ReturnType<typeof load>>>();
  const rewindYear = $derived(screenData && isRewindSeason(screenData.today) ? rewindYearFor(screenData.today) : null);
  const rewindHidden = $derived(
    !screenData?.settings.rewind_enabled || screenData.settings.rewind_dismissed === rewindYear,
  );
  const navPath = $derived(screenData?.path ?? currentPath());
  let error = $state("");
  let store: Awaited<ReturnType<typeof open>>;
  let version = 0;
  let dispose = () => {};
  function attach(view: string) {
    const toggle = initRestToggle();
    const cleanup = view === "Board" ? initBoard() : view === "History" || view === "Queue" ? initBagRowTags() : undefined;
    const history = view === "History" ? initHistory() : undefined;
    const donuts = view === "Stats" ? initDonuts() : undefined;
    if (view === "Stats") {
      initChart();
      initChartViews();
      initSectionJumps();
    }
    return () => {
      toggle();
      cleanup?.();
      history?.();
      donuts?.();
    };
  }
  async function render(scroll = false) {
    const request = ++version;
    try {
      const next = await load(store);
      if (request !== version) return;
      dispose();
      if (screenData?.page.view === "Bag" && screenData.page.data.imgSrc?.startsWith("blob:"))
        URL.revokeObjectURL(screenData.page.data.imgSrc);
      screenData = next;
      const pageName = screenData.page.view === "Help" && screenData.page.topic ? `${screenData.page.topic.title} help` : screenData.page.view;
      document.title = pageName + (preview ? ` / PR #${preview.pr}` : " / Off Roast demo");
      await tick();
      dispose = attach(next.page.view);
      if (scroll) window.scrollTo(0, 0);
      restoreScroll();
      flushQueuedToast();
    } catch (e) {
      console.error(e);
      error = "Couldn’t open the demo. Check that browser storage is enabled.";
    }
  }
  onMount(() => {
    const disposeNav = initAppNav();
    void open()
      .then((value) => {
        store = value;
        connect(store);
        return render();
      })
      .catch((e) => {
        console.error(e);
        error = "Couldn’t load the sample collection. Check browser storage or reset the demo.";
      });
    const change = (event: HashChangeEvent) => {
      if (store && canLeaveDemo(event)) void render(true);
    };
    const refresh = () => {
      if (canLeaveDemo()) void render();
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("demo-refresh", refresh);
    return () => {
      dispose();
      disposeNav();
      window.removeEventListener("hashchange", change);
      window.removeEventListener("demo-refresh", refresh);
    };
  });
  async function restart() {
    if (!confirm("Reset the demo? This clears your changes and photos in this browser.")) return;
    try {
      if (store) await store.restart();
      else await reset();
      toast.dismiss();
      localStorage.removeItem("demo:rest-timeline");
      localStorage.removeItem("demo:notes-by-family");
      for (const k of Object.keys(sessionStorage)) if (k.startsWith("demo:")) sessionStorage.removeItem(k);
      history.replaceState(null, "", "/demo");
      if (!store) location.reload();
      else {
        error = "";
        await render(true);
      }
    } catch {
      error = "Couldn’t reset the demo. Check your browser’s storage settings.";
    }
  }
</script>

<a
  href="#main-content"
  onclick={(e) => {
    e.preventDefault();
    document.getElementById("main-content")?.focus();
  }}
  class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:font-ui focus:font-semibold focus:text-ink focus:shadow-float"
>
  Skip to content
</a>
<header class="font-ui">
  {#if preview}<aside aria-label="Development preview" class="preview-banner">
      <div class="demo-bar">
        <strong>PR #{preview.pr} <span class="long">development</span> preview</strong>
        <span class="privacy">{preview.sha ? `Build ${preview.sha}. ` : ""}Not the live app.</span>
        <button type="button" onclick={restart} aria-label="Reset demo">
          <Icon name="arrow-counter-clockwise" size={16} />
          <span>Reset <span class="long">demo</span></span>
        </button>
        <a class="pr-link" href={`https://github.com/yountdev/offroast/pull/${preview.pr}`}><span>View <span class="long">pull request</span></span></a>
      </div>
    </aside>
  {:else}<aside aria-label="Demo mode" class="demo-banner">
      <div class="demo-bar">
        <strong>Demo mode</strong>
        <span class="privacy">Edits stay in this browser.</span>
        <button type="button" onclick={restart} aria-label="Reset demo">
          <Icon name="arrow-counter-clockwise" size={16} />
          <span>Reset <span class="long">demo</span></span>
        </button>
        <a class="signup" href="/" aria-label="About Off Roast"><span>About <span class="long">Off Roast</span></span></a>
      </div>
    </aside>{/if}
</header>
<AppHeader path={navPath} back={screenData?.page.view === "Bag"} {rewindYear} {rewindHidden} rewindOnPhones={screenData?.today.slice(5, 7) === "12"} />
<main id="main-content" tabindex="-1" class={MAIN_CLASS}>
  {#if error}<p role="alert">{error}</p>
  {:else if screenData}
    {#key screenData}
      {@const page = screenData.page}
      {#if page.view === "Queue"}<Queue data={page.data} search={screenData.search} />
      {:else if page.view === "Board"}<Board data={page.data} />
      {:else if page.view === "History"}<History data={page.data} search={screenData.search} />
      {:else if page.view === "Stats"}<Stats data={page.data} />
      {:else if page.view === "Bag"}<Detail data={page.data} />
      {:else if page.view === "Order"}<OrderPage {...page.data} today={screenData.today} />
      {:else if page.view === "Add a bag"}<div class="max-w-3xl">
          <div class="page-head"><h1 class="page-title">Add a bag</h1></div>
          <section class="rounded-md border border-line bg-surface p-5 sm:p-6">
            <AddBag lists={page.lists} today={screenData.today} lastRoastDate={page.lastRoastDate} pricing={page.pricing} agtron={screenData.settings.agtron_enabled} rest={page.rest} fromOrder={page.fromOrder} roaster={page.roaster} />
          </section>
        </div>
      {:else if page.view === "Help"}<HelpPage slug={page.topic?.slug} />
      {:else if page.view === "Rewind"}<div class="page-head mx-auto max-w-[44rem]"><h1 class="page-title">Off Roast Rewind</h1></div>
        <RewindDeck report={page.report} spend={page.spend} />
      {:else if page.view === "Settings"}
        <div class="page-head"><h1 class="page-title">Settings</h1></div>
        <div class="lg:grid lg:grid-cols-[10.5rem_minmax(0,46rem)] lg:items-start lg:gap-14">
          <SettingsNav page={settingsPage(screenData.path)} hide={["account"]} />
          <div class="min-w-0">
            {#if page.list}
              {@const meta = LIST_PAGES[page.list]}
              <section class="settings-section">
                <h2>{meta.label}</h2>
                <p class="settings-intro">{meta.intro}</p>
                <TagManager options={page.options} list={page.list} restEnabled={page.rest.enabled} />
              </section>
            {:else if page.prices}<PricesSettings {...page.prices} tracking={screenData.settings.price_tracking} />
            {:else if screenData.path === "/settings/rest"}<RestWindowSettings initial={page.rest} defaults={DEFAULT_REST_CONFIG} />
            {:else}<General settings={screenData.settings} />{/if}
          </div>
        </div>
      {/if}
    {/key}
  {:else}<p role="status">Opening the demo…</p>{/if}
  <VersionFooter path={navPath} />
</main>
<TabBar path={navPath} />
<ToastHost />

<style>
  .demo-banner {
    background: var(--color-ink);
    color: var(--color-bg);
  }

  .preview-banner {
    background: var(--color-accent);
    color: var(--color-surface);
    border-bottom: 1px solid color-mix(in srgb, var(--color-bg) 25%, transparent);
  }

  .preview-banner .demo-bar {
    min-height: 2.75rem;
  }

  .pr-link {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    font-weight: 550;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .pr-link:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 0.375rem;
  }

  .demo-bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    max-width: 76rem;
    margin-inline: auto;
    padding-inline: 1rem;
    font-size: 0.875rem;
    line-height: 1.4;
  }

  .demo-bar strong {
    font-weight: 650;
  }

  .privacy,
  .signup {
    color: color-mix(in srgb, currentColor 80%, transparent);
  }

  .signup {
    border-inline-start: 1px solid color-mix(in srgb, currentColor 30%, transparent);
    padding-inline-start: 1rem;
  }

  .demo-bar button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-height: 2.75rem;
    margin-inline-start: auto;
    padding-inline: 0.25rem;
    cursor: pointer;
    font-weight: 550;
    text-underline-offset: 0.2em;
  }

  .signup {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    text-underline-offset: 0.2em;
  }

  .demo-bar button:hover,
  .signup:hover {
    text-decoration: underline;
  }

  .demo-bar button:focus-visible,
  .signup:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 0.375rem;
  }

  @media (max-width: 44rem) {
    .demo-bar {
      gap: 0.75rem;
      font-size: 0.8125rem;
    }

    .privacy {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .signup {
      padding-inline-start: 0.75rem;
    }

    .long {
      display: none;
    }
  }
</style>
