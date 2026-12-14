<script lang="ts">
  import { initBoard } from "../scripts/board";
  import { initHistory } from "../scripts/history";
  import { initChart } from "../scripts/chart";
  import { initRestToggle } from "../scripts/rest-toggle";
  import { initBagRowTags } from "../scripts/bag-row-tags";
  import { onMount, tick } from "svelte";
  import { toast } from "svelte-sonner";
  import { open, reset } from "./database";
  import { load } from "./load";
  import { connect } from "./actions";
  import { canLeaveDemo } from "../lib/unsaved";
  import { route } from "../lib/client";
  import { flushQueuedToast, restoreScroll } from "../lib/toast";
  import Queue from "../views/Queue.svelte";
  import Board from "../views/Board.svelte";
  import History from "../views/History.svelte";
  import Detail from "../views/Detail.svelte";
  import Stats from "../views/Stats.svelte";
  import Roasters from "../views/Roasters.svelte";
  import Order from "./Order.svelte";
  import Subscriptions from "./Subscriptions.svelte";
  import AddBag from "../components/bags/AddBag.svelte";
  import RewindDeck from "../components/RewindDeck.svelte";
  import Tracking from "../components/settings/Tracking.svelte";
  import RestWindowSettings from "../components/rest/RestWindowSettings.svelte";
  import TagManager from "../components/TagManager.svelte";
  import Icon from "../components/Icon.svelte";
  import ToastHost from "../components/ToastHost.svelte";
  import { SETTINGS_GROUPS, LIST_PAGES } from "../components/settings/pages";
  import { DEFAULT_REST_CONFIG } from "../shared/rest-window";
  const nav = [
    ["/", "Queue"],
    ["/board", "Board"],
    ["/all", "History"],
    ["/roasters", "Roasters"],
    ["/stats", "Stats"],
    ["/rewind", "Rewind"],
    ["/settings", "Settings"],
  ];
  let screenData = $state.raw<Awaited<ReturnType<typeof load>>>();
  let error = $state("");
  let store: Awaited<ReturnType<typeof open>>;
  let version = 0;
  let dispose = () => {};
  function attach(view: string) {
    const toggle = initRestToggle();
    const cleanup = view === "Board" ? initBoard() : view === "History" || view === "Queue" ? initBagRowTags() : undefined;
    if (view === "History") initHistory();
    if (view === "Roasters") initChart();
    return () => {
      toggle();
      cleanup?.();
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
      document.title = screenData.page.view + " / Off Roast demo";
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

<header class="border-b border-line font-ui">
  <aside aria-label="Demo mode" class="demo-banner">
    <div class="demo-bar">
      <strong>Demo mode</strong>
      <span class="privacy">Edits stay in this browser.</span>
      <button type="button" onclick={restart}>
        <Icon name="arrow-counter-clockwise" size={16} />
        Reset demo
      </button>
      <span class="signup">Signups coming soon</span>
    </div>
  </aside>
  <div class="mx-auto flex max-w-[76rem] flex-wrap items-center gap-x-5 px-4 py-2">
    <a href="/" aria-label="Off Roast home">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/brand/wordmark-reversed.svg" /><img
          src="/brand/wordmark.svg"
          width="120"
          height="26"
          alt="Off Roast"
        />
      </picture>
    </a>
    <nav aria-label="Demo" class="order-last flex w-full flex-wrap gap-x-4 md:order-none md:w-auto">
      {#each nav as [path, label]}
        <a
          href={route(path)}
          data-rewind-nav={path === "/rewind" ? true : undefined}
          style:display={path === "/rewind" && screenData && !screenData.settings.rewind_enabled ? "none" : undefined}
          aria-current={screenData?.path === path ? "page" : undefined}
          class="py-2 text-muted no-underline hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-ink"
        >
          {label}
        </a>
      {/each}
    </nav>
    <a class="btn ml-auto" href={route("/add")}>Add bag</a>
  </div>
</header>
<main class="mx-auto max-w-[76rem] px-4 py-6 pb-24 lg:px-5">
  {#if error}<p role="alert">{error}</p>
  {:else if screenData}
    {#key screenData}
      {@const page = screenData.page}
      {#if page.view === "Queue"}<Queue data={page.data} search={screenData.search} />
      {:else if page.view === "Board"}<Board data={page.data} />
      {:else if page.view === "History"}<History data={page.data} search={screenData.search} />
      {:else if page.view === "Stats"}<Stats data={page.data} spend={page.spend} />
      {:else if page.view === "Roasters"}<Roasters data={page.data} />
      {:else if page.view === "Bag"}<Detail data={page.data} price={page.price} />
      {:else if page.view === "Order"}<Order order={page.order} />
      {:else if page.view === "Add a bag"}<div class="max-w-3xl">
          <div class="page-head"><h1 class="page-title">Add a bag</h1></div>
          <AddBag lists={page.lists} today={screenData.today} />
        </div>
      {:else if page.view === "Rewind"}<div class="page-head mx-auto max-w-[44rem]"><h1 class="page-title">Off Roast Rewind</h1></div>
        <RewindDeck report={page.report} />
      {:else if page.view === "Settings"}
        <div class="page-head"><h1 class="page-title">Settings</h1></div>
        <div class="lg:grid lg:grid-cols-[10.5rem_minmax(0,46rem)] lg:gap-14">
          <nav aria-label="Settings" class="mb-5 flex flex-wrap gap-x-4 lg:block">
            {#each SETTINGS_GROUPS as group}{#each group.pages as p}{#if p.key !== "account"}
                  <a
                    href={route(p.href)}
                    aria-current={screenData.path === p.href ? "page" : undefined}
                    class="block py-2 text-muted no-underline hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-ink"
                  >
                    {p.label}
                  </a>
                {/if}{/each}{#if group.label === "Preferences"}<a
                    href={route("/settings/subscriptions")}
                    aria-current={screenData.path === "/settings/subscriptions" ? "page" : undefined}
                    class="block py-2 text-muted no-underline hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-ink"
                  >
                    Subscriptions
                  </a>{/if}{/each}
          </nav>
          <div class="min-w-0">
            {#if page.list}
              {@const meta = LIST_PAGES[page.list]}
              <section class="settings-section">
                <h2>{meta.label}</h2>
                <p class="settings-intro">{meta.intro}</p>
                <TagManager options={page.options} list={page.list} restEnabled={page.rest.enabled} />
              </section>
            {:else if page.subscriptions}<Subscriptions subscriptions={page.subscriptions} />
            {:else if screenData.path === "/settings/rest"}<RestWindowSettings initial={page.rest} defaults={DEFAULT_REST_CONFIG} />
            {:else}<Tracking settings={screenData.settings} />{/if}
          </div>
        </div>
      {/if}
    {/key}
  {:else}<p role="status">Opening the demo…</p>{/if}
</main>
<ToastHost />

<style>
  .demo-banner {
    background: var(--color-ink);
    color: var(--color-bg);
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

  .demo-bar button:hover {
    text-decoration: underline;
  }

  .demo-bar button:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 0.375rem;
  }

  @media (max-width: 44rem) {
    .demo-bar {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0 0.5rem;
      padding-block-start: 0.625rem;
      font-size: 0.8125rem;
    }

    .demo-bar strong {
      grid-area: 1 / 1;
      font-size: 0.9375rem;
    }

    .signup {
      grid-area: 1 / 1 / 2 / -1;
      justify-self: end;
      max-width: 55%;
      border: 0;
      padding: 0;
      text-align: right;
    }

    .demo-bar button {
      margin-inline-end: -0.25rem;
    }
  }
</style>
