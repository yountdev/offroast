<script lang="ts">
  import { demo, route } from "../lib/client";
  import Icon from "./Icon.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { formatRewindText, houseLotHeadline, type BagHighlight, type RewindReport } from "../lib/rewind";
  import { canShareRewindCard, downloadRewindCardPng, shareRewindCardPng } from "../lib/rewind-card";
  import { compareFamilies, FAMILY_TONE, formatDate, formatGrams, formatWeight, plural, STATE_LABEL, STATE_TONE } from "../lib/ui";
  import type { BagState } from "../shared/rest";
  import type { Family } from "../shared/schemas";
  import type { SpendView } from "../lib/db/pricing";
  import { formatMoney } from "../shared/cost";

  type SlideId = "cover" | "rhythm" | "roasters" | "passport" | "flavors" | "vault" | "spend" | "superlatives" | "keepsake";

  interface SlideDef {
    id: SlideId;
    label: string;
  }

  let { report, spend = null }: { report: RewindReport; spend?: SpendView | null } = $props();
  const avgRoasterSpend = $derived(
    spend && spend.roasterSpend.length > 1 ? spend.roasterSpend.reduce((n, r) => n + r.cents, 0) / spend.roasterSpend.length : 0,
  );
  const topSpend = $derived(spend?.roasterSpend.find((r) => r.name !== "No roaster"));

  const stateOrder: BagState[] = ["empty", "open", "sealed", "frozen"];
  const triviaStorageKey = $derived(`${demo ? "demo:" : ""}offroast-rewind-trivia-${report.year}`);

  const highlightRows = $derived.by(() => {
    const h = report.highlights;
    const items: { label: string; item: BagHighlight }[] = [];
    if (h.firstBag) items.push({ label: "First of the year", item: h.firstBag });
    if (h.latestBag) items.push({ label: "Latest addition", item: h.latestBag });
    if (h.heaviestBag) items.push({ label: "Biggest bag", item: h.heaviestBag });
    if (h.smallestBag) items.push({ label: "Smallest micro-lot", item: h.smallestBag });
    if (h.mostComplexBag) items.push({ label: "Most tasting notes", item: h.mostComplexBag });
    if (h.longestRestedBag) items.push({ label: "Most patient rest", item: h.longestRestedBag });
    if (h.deepestFreezeBag) items.push({ label: "Deepest freeze", item: h.deepestFreezeBag });
    if (h.fastestFinishBag) items.push({ label: "Fastest finish", item: h.fastestFinishBag });
    return items;
  });

  const caffeineSpan = $derived(
    ["col-span-2 sm:col-span-1", "col-span-1 sm:col-span-3", "col-span-2 sm:col-span-2"][
      Number(Boolean(report.restAtOpen)) + Number(Boolean(report.daysToFinish))
    ],
  );

  const slides = $derived.by((): SlideDef[] => {
    if (report.totalBags === 0) return [];
    const list: SlideDef[] = [{ id: "cover", label: "Overview" }];
    if (report.activeMonths > 0) list.push({ id: "rhythm", label: "Calendar" });
    if (report.topRoasters.length > 0) list.push({ id: "roasters", label: "Roasters" });
    if (report.topOrigins.length > 0 || report.topProcesses.length > 0 || report.topVarietals.length > 0) {
      list.push({ id: "passport", label: "Passport" });
    }
    if (report.flavorFamilies.length > 0 || report.topNotes.length > 0) {
      list.push({ id: "flavors", label: "Flavors" });
    }
    list.push({ id: "vault", label: "Vault & pace" });
    if (spend) list.push({ id: "spend", label: "Spending" });
    if (highlightRows.length >= 2) list.push({ id: "superlatives", label: "Highlights" });
    list.push({ id: "keepsake", label: "Tasting card" });
    return list;
  });

  let deckEl = $state<HTMLElement | null>(null);
  let controlsEl = $state<HTMLElement | null>(null);
  let index = $state(0);
  let direction = $state<1 | -1>(1);
  let viewAll = $state(false);
  let selectedMonth = $state<number | null>(null);
  let hoveredFamily = $state<Family | null>(null);
  let pinnedFamily = $state<Family | null>(null);
  let guessedRoasterId = $state<number | "skipped" | null>(null);
  let hydrated = $state(false);

  let downloading = $state(false);
  let sharing = $state(false);
  let canShare = $state(false);
  let statusMessage = $state("");
  let actionError = $state("");
  let showCopyFallback = $state(false);
  let statusTimer: ReturnType<typeof setTimeout> | undefined;

  let touchStartX = 0;
  let touchStartY = 0;

  onMount(() => {
    const params = new URLSearchParams(demo ? location.hash.split("?")[1] ?? "" : location.search);
    if (params.get("view") === "all") viewAll = true;
    const slideParam = params.get("slide");
    if (slideParam) {
      const found = slides.findIndex((s) => s.id === slideParam);
      if (found >= 0) index = found;
    }
    const monthParam = Number(params.get("month"));
    if (Number.isInteger(monthParam) && monthParam >= 1 && monthParam <= 12) {
      const bucket = report.months.find((m) => m.month === monthParam && m.bags > 0);
      if (bucket) selectedMonth = monthParam;
    }
    try {
      const saved = sessionStorage.getItem(triviaStorageKey);
      if (saved === "skipped") guessedRoasterId = "skipped";
      else if (saved && /^\d+$/.test(saved)) guessedRoasterId = Number(saved);
    } catch {
      // sessionStorage unavailable
    }
    canShare = canShareRewindCard();
    hydrated = true;
  });

  $effect(() => {
    const len = slides.length;
    untrack(() => {
      if (index >= len) index = Math.max(0, len - 1);
    });
  });

  $effect(() => {
    if (!hydrated || typeof window === "undefined") return;
    const active = slides[index];
    const url = new URL(demo ? location.hash.slice(1) : location.href, location.origin);
    if (viewAll) {
      url.searchParams.set("view", "all");
      url.searchParams.delete("slide");
    } else {
      url.searchParams.delete("view");
      if (active && index > 0) url.searchParams.set("slide", active.id);
      else url.searchParams.delete("slide");
    }
    if (selectedMonth !== null) url.searchParams.set("month", String(selectedMonth));
    else url.searchParams.delete("month");
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (route(nextUrl) !== `${location.pathname}${location.search}${location.hash}`) {
      history.replaceState(history.state, "", route(nextUrl));
    }
  });

  $effect(() => {
    if (!hydrated || typeof sessionStorage === "undefined") return;
    try {
      if (guessedRoasterId === null) sessionStorage.removeItem(triviaStorageKey);
      else sessionStorage.setItem(triviaStorageKey, String(guessedRoasterId));
    } catch {
      // ignore storage quota errors
    }
  });

  const activeSlide = $derived(slides[index] ?? null);
  const maxMonthBags = $derived(Math.max(1, ...report.months.map((m) => m.bags)));
  const maxRoasterBags = $derived(Math.max(1, ...report.topRoasters.map((r) => r.bags)));
  const maxOriginBags = $derived(Math.max(1, ...report.topOrigins.map((o) => o.bags)));
  const orderedFlavorFamilies = $derived([...report.flavorFamilies].sort((a, b) => compareFamilies(a.family, b.family)));
  const maxFamilyBags = $derived(Math.max(1, ...orderedFlavorFamilies.map((f) => f.bags)));
  const totalFamilyHits = $derived(Math.max(1, orderedFlavorFamilies.reduce((s, f) => s + f.bags, 0)));
  const activeFamily = $derived(hoveredFamily ?? pinnedFamily);
  const activeFamilyEntry = $derived(
    activeFamily ? (orderedFlavorFamilies.find((f) => f.family === activeFamily) ?? null) : null,
  );
  const togglePinnedFamily = (fam: Family) => {
    pinnedFamily = pinnedFamily === fam ? null : fam;
    hoveredFamily = null;
  };
  const activeSeasonsCount = $derived(report.seasons.filter((s) => s.bags > 0).length);
  const hasHouseLot = $derived(Boolean(report.topRoasters[0] || report.topOrigins[0]));

  const flavorSpectrumAria = $derived.by(() => {
    if (!orderedFlavorFamilies.length) return "Flavor spectrum";
    const summary = orderedFlavorFamilies
      .map((f) => `${f.label} ${f.share}%`)
      .join(", ");
    return `Flavor spectrum: ${summary}`;
  });

  const stateBarAria = $derived.by(() => {
    const parts = stateOrder
      .filter((st) => report.states[st] > 0)
      .map((st) => `${STATE_LABEL[st]} ${report.states[st]}`);
    return `Bag states: ${parts.join(", ")}`;
  });

  const selectedMonthBucket = $derived(
    selectedMonth !== null ? (report.months.find((m) => m.month === selectedMonth) ?? null) : null,
  );

  const showRoasterTrivia = $derived(
    !viewAll && report.roasterTrivia.length >= 3 && guessedRoasterId === null,
  );

  const triviaVerdict = $derived.by(() => {
    if (typeof guessedRoasterId !== "number" || !report.topRoasters[0]) return null;
    const winner = report.topRoasters[0];
    if (guessedRoasterId === winner.id) {
      return `Nailed it. ${winner.name} led with ${plural(winner.bags, "bag")}.`;
    }
    const picked = report.roasterTrivia.find((r) => r.id === guessedRoasterId);
    return picked
      ? `Not quite. You picked ${picked.name} (${plural(picked.bags, "bag")}), but ${winner.name} led with ${plural(winner.bags, "bag")}.`
      : null;
  });

  const lotHeadline = $derived(houseLotHeadline(report));

  async function focusSlideHeading(revealControls: boolean) {
    await tick();
    if (revealControls && controlsEl && controlsEl.getBoundingClientRect().top < 0) {
      controlsEl.scrollIntoView({ block: "start" });
    }
    const heading = deckEl?.querySelector<HTMLElement>("article h2[tabindex='-1']");
    heading?.focus({ preventScroll: true });
  }

  function goTo(nextIndex: number, moveFocus = true) {
    if (nextIndex < 0 || nextIndex >= slides.length || nextIndex === index) return;
    direction = nextIndex > index ? 1 : -1;
    index = nextIndex;
    if (moveFocus) void focusSlideHeading(true);
  }

  function prev() {
    goTo(index - 1);
  }

  function next() {
    if (index < slides.length - 1) goTo(index + 1);
    else {
      guessedRoasterId = null;
      selectedMonth = null;
      goTo(0);
    }
  }

  function pickTrivia(choice: number | "skipped") {
    guessedRoasterId = choice;
    void focusSlideHeading(false);
  }

  function toggleMonth(month: number) {
    selectedMonth = selectedMonth === month ? null : month;
  }

  function onKeydown(event: KeyboardEvent) {
    if (viewAll || slides.length === 0) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (index < slides.length - 1) goTo(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      prev();
    } else if (event.key === "Home") {
      event.preventDefault();
      goTo(0);
    } else if (event.key === "End") {
      event.preventDefault();
      goTo(slides.length - 1);
    } else if (event.key === " " && !(target instanceof HTMLElement && target.matches("button, a, summary"))) {
      event.preventDefault();
      if (index < slides.length - 1) goTo(index + 1);
    }
  }

  function onTouchStart(event: TouchEvent) {
    if (viewAll || event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
  }

  function onTouchEnd(event: TouchEvent) {
    if (viewAll || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - touchStartX;
    const dy = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 48 && Math.abs(dy) < 40) {
      if (dx < 0 && index < slides.length - 1) goTo(index + 1);
      else if (dx > 0 && index > 0) goTo(index - 1);
    }
  }

  function flashStatus(msg: string) {
    actionError = "";
    statusMessage = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => (statusMessage = ""), 4000);
  }

  async function copySummary() {
    actionError = "";
    showCopyFallback = false;
    const text = formatRewindText(report);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      flashStatus("Summary copied to clipboard.");
    } catch {
      actionError = "Could not access the clipboard. Copy the summary text below instead.";
      showCopyFallback = true;
    }
  }

  async function downloadPng() {
    if (downloading) return;
    downloading = true;
    actionError = "";
    try {
      await downloadRewindCardPng(report);
      flashStatus(`Saved off-roast-rewind-${report.year}.png.`);
    } catch {
      actionError = "Could not generate the PNG card in this browser. Try Copy summary instead.";
    } finally {
      downloading = false;
    }
  }

  async function sharePng() {
    if (sharing) return;
    sharing = true;
    actionError = "";
    try {
      const shared = await shareRewindCardPng(report);
      if (shared) flashStatus("Card shared.");
    } catch {
      actionError = "Could not open the share sheet. Try Download PNG instead.";
    } finally {
      sharing = false;
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="page-head mx-auto max-w-[44rem]">
  <h1 class="page-title">Off Roast Rewind</h1>
  {#if report.totalBags > 0}
    <button type="button" role="switch" aria-checked={viewAll} class="view-switch border-transparent bg-transparent px-0 hover:border-transparent" onclick={() => (viewAll = !viewAll)}>
      <span class="view-switch-track" aria-hidden="true"><span class="view-switch-knob"></span></span>
      All cards
    </button>
  {/if}
</div>

{#if report.totalBags === 0}
  <section class="mx-auto max-w-[38rem] rounded-md border border-line bg-surface p-7 font-ui">
    <h2 class="m-0 text-[1.4rem] font-bold tracking-[-0.02em]">No bags logged in {report.year}</h2>
    <p class="mt-2 mb-5 text-muted">
      Off Roast Rewind builds your year from roast dates (or log dates when a roast date isn't set). Add a bag from {report.year} or switch to another year to see its tasting card.
    </p>
    <div class="flex flex-wrap gap-2.5">
      <a class="btn" href={route("/add")}>Add bag</a>
      {#each report.availableYears.filter((y) => y !== report.year) as otherYear (otherYear)}
        <a class="btn btn-quiet" href={route(`/rewind?year=${otherYear}`)}>View {otherYear}</a>
      {/each}
    </div>
  </section>
{:else}
  <div bind:this={deckEl} class="mx-auto max-w-[44rem]">
    {#if report.availableYears.length > 1}
      <div class="mb-4 flex flex-wrap items-center gap-1.5 font-ui" role="group" aria-label="Choose year">
        {#each report.availableYears as y (y)}
          <a
            href={route(`/rewind?year=${y}`)}
            aria-current={y === report.year ? "page" : undefined}
            class="inline-flex min-h-[2.1rem] items-center rounded-md border border-line bg-surface px-3 text-[0.9rem] tabular-nums text-muted no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink pointer-coarse:min-h-11"
          >
            {y}
          </a>
        {/each}
      </div>
    {/if}

    {#if !viewAll}
      <nav aria-label="Rewind chapters" class="mb-1 grid gap-1.5" style={`grid-template-columns: repeat(${slides.length}, minmax(0, 1fr))`}>
        {#each slides as slide, i (slide.id)}
          <button
            type="button"
            class="group flex min-h-7 cursor-pointer items-center border-0 bg-transparent px-0 py-2 pointer-coarse:min-h-11"
            aria-label={`Chapter ${i + 1} of ${slides.length}: ${slide.label}`}
            aria-current={i === index ? "step" : undefined}
            onclick={() => goTo(i)}
          >
            <span
              class={`block h-[3px] w-full rounded-full transition-colors duration-150 motion-reduce:transition-none ${
                i < index
                  ? "bg-ink"
                  : i === index
                    ? "bg-accent"
                    : "bg-line group-hover:bg-muted"
              }`}
            ></span>
          </button>
        {/each}
      </nav>
    {/if}

    {#if !viewAll && slides.length > 1}
      <div bind:this={controlsEl} class="mb-4 grid scroll-mt-4 grid-cols-[1fr_auto_1fr] items-center gap-3 font-ui">
        <button
          type="button"
          class="btn btn-quiet justify-self-start"
          disabled={index === 0}
          aria-keyshortcuts="ArrowLeft"
          onclick={prev}
        >
          <Icon name="caret-left" />
          <span class="max-[22rem]:sr-only">Previous</span>
        </button>

        <span class="inline-flex items-center justify-center gap-2 text-[0.9rem] whitespace-nowrap tabular-nums text-muted" aria-live="polite">
          <span>{index + 1} / {slides.length}</span>
          {#if activeSlide}
            <span class="sr-only sm:not-sr-only text-ink/80">{activeSlide.label}</span>
          {/if}
        </span>

        <button
          type="button"
          class={`${index === slides.length - 1 ? "btn btn-quiet" : "btn"} justify-self-end`}
          aria-keyshortcuts={index === slides.length - 1 ? undefined : "ArrowRight Space"}
          onclick={next}
        >
          {index === slides.length - 1 ? "Replay" : "Next"}
          <Icon name={index === slides.length - 1 ? "arrow-counter-clockwise" : "caret-right"} />
        </button>
      </div>
    {/if}

    <section
      aria-label={`Off Roast Rewind ${report.year}`}
      class={viewAll ? "grid grid-cols-1 gap-5" : "relative"}
      ontouchstart={onTouchStart}
      ontouchend={onTouchEnd}
    >
      {#each viewAll ? slides : activeSlide ? [activeSlide] : [] as slide (slide.id)}
        <article
          class={`rewind-card min-w-0 rounded-md border p-6 sm:p-8 ${slide.id === "cover" ? "rewind-cover border-ink bg-ink text-bg" : "border-line bg-surface"} ${
            !viewAll ? (direction > 0 ? "rewind-enter-next" : "rewind-enter-prev") : ""
          }`}
          aria-label={slide.label}
        >
          {#if slide.id === "cover"}
            <div class="flex flex-col justify-between gap-7">
              <div>
                <div class="-ml-[0.06em] text-[clamp(5rem,22vw,10rem)] leading-[0.82] font-black tracking-[-0.06em] tabular-nums">
                  {report.year}
                </div>
                <h2 tabindex="-1" class="mt-5 mb-2 text-[clamp(1.45rem,4vw,1.9rem)] leading-[1.15] tracking-[-0.02em] text-bg outline-none">
                  Your year on the counter
                </h2>
                <p class="m-0 max-w-[54ch] font-ui text-[0.98rem] text-bg/70">
                  {plural(report.uniqueRoasters, "roaster")} and {plural(report.uniqueOrigins, "origin")} logged across {plural(report.activeMonths, "month")}.
                </p>
              </div>

              <dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-bg/20 pt-6 sm:grid-cols-4">
                <div>
                  <dt class="font-ui text-[0.82rem] text-bg/70">Bags logged</dt>
                  <dd class="rewind-stat m-0 mt-1 text-[clamp(1.6rem,6vw,2.25rem)] leading-tight font-bold whitespace-nowrap">
                    {report.totalBags.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt class="font-ui text-[0.82rem] text-bg/70">Total coffee</dt>
                  <dd class="rewind-stat m-0 mt-1 text-[clamp(1.6rem,6vw,2.25rem)] leading-tight font-bold whitespace-nowrap">
                    {formatWeight(report.totalGrams)}
                  </dd>
                </div>
                <div>
                  <dt class="font-ui text-[0.82rem] text-bg/70">Est. cups (15g)</dt>
                  <dd class="rewind-stat m-0 mt-1 text-[clamp(1.6rem,6vw,2.25rem)] leading-tight font-bold whitespace-nowrap">
                    ~{report.estimatedCups.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt class="font-ui text-[0.82rem] text-bg/70">Tasting notes</dt>
                  <dd class="rewind-stat m-0 mt-1 text-[clamp(1.6rem,6vw,2.25rem)] leading-tight font-bold whitespace-nowrap">
                    {report.uniqueTastingNotes.toLocaleString("en-US")}
                  </dd>
                </div>
              </dl>
            </div>

          {:else if slide.id === "rhythm"}
            <div>
              <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                {#if report.peakMonth}
                  {report.peakMonth.fullLabel} was your biggest month
                {:else}
                  Your coffee calendar
                {/if}
              </h2>
              {#if report.peakMonth}
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  {plural(report.peakMonth.bags, "bag")} ({formatWeight(report.peakMonth.grams)}) landed in {report.peakMonth.fullLabel}, across {plural(report.activeMonths, "active month")}. Tap any month to inspect its bags.
                </p>
              {/if}

              <div class="pb-1">
                <div class="grid grid-cols-12 items-end gap-1 sm:gap-2" role="group" aria-label="Monthly bag count chart from January to December">
                  {#each report.months as m (m.month)}
                    {@const isPeak = report.peakMonth?.month === m.month && m.bags > 0}
                    {@const isSelected = selectedMonth === m.month}
                    {@const pct = m.bags > 0 ? Math.max(10, Math.round((m.bags / maxMonthBags) * 100)) : 0}
                    {#if m.bags > 0}
                      <button
                        type="button"
                        class="group flex min-w-0 flex-col items-center gap-1.5 border-0 bg-transparent p-0 font-ui"
                        aria-expanded={isSelected}
                        aria-controls={isSelected ? "rewind-month-panel" : undefined}
                        aria-label={`${m.fullLabel}: ${plural(m.bags, "bag")}`}
                        onclick={() => toggleMonth(m.month)}
                      >
                        <span class={`text-[0.75rem] tabular-nums ${isSelected ? "font-semibold text-accent" : isPeak ? "font-semibold text-ink" : "text-muted"}`}>
                          {m.bags}
                        </span>
                        <span class={`flex h-36 w-full items-end rounded-t-[4px] transition-colors duration-100 motion-reduce:transition-none ${isSelected ? "bg-sunken ring-1 ring-ink" : "bg-sunken/70 group-hover:bg-sunken"}`}>
                          <span
                            class={`rewind-bar-y w-full rounded-t-[4px] ${
                              isSelected ? "bg-accent" : isPeak ? "bg-ink group-hover:bg-ink/85" : "bg-ink/40 group-hover:bg-ink/75"
                            }`}
                            style={`height: ${pct}%`}
                          ></span>
                        </span>
                        <span class={`text-[0.75rem] ${isSelected ? "font-semibold text-accent" : isPeak ? "font-semibold text-ink" : "text-muted"}`}>
                          <span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span>
                        </span>
                      </button>
                    {:else}
                      <div class="flex min-w-0 flex-col items-center gap-1.5 font-ui">
                        <span class="text-[0.75rem] text-muted" aria-hidden="true">&nbsp;</span>
                        <div class="flex h-36 w-full items-end rounded-t-[4px] bg-sunken/50"></div>
                        <span class="text-[0.75rem] text-muted"><span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span></span>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>

              {#if selectedMonthBucket}
                <div id="rewind-month-panel" class="mt-5 border-t border-line pt-4 font-ui">
                  <div class="mb-2 flex items-center justify-between gap-2">
                    <div class="flex flex-wrap items-baseline gap-x-2">
                      <h3 class="m-0 text-base font-semibold text-ink">
                        {selectedMonthBucket.fullLabel} {report.year}
                      </h3>
                      <span class="text-[0.82rem] text-muted">
                        {plural(selectedMonthBucket.bags, "bag")} / {formatWeight(selectedMonthBucket.grams)}
                      </span>
                    </div>
                    <button
                      type="button"
                      class="btn btn-quiet btn-small"
                      onclick={() => (selectedMonth = null)}
                    >
                      Close
                    </button>
                  </div>
                  <ul class="m-0 max-h-52 list-none divide-y divide-line overflow-y-auto p-0">
                    {#each selectedMonthBucket.items as item (item.id)}
                      <li class="flex items-baseline justify-between gap-3 py-2 text-[0.88rem]">
                        <span class="min-w-0 truncate">
                          <a href={route(`/bags/${item.id}`)} class="font-medium text-ink no-underline hover:text-accent hover:underline">
                            {item.name}
                          </a>
                          {#if item.roaster && item.name !== item.roaster}
                            <span class="ml-1.5 text-[0.82rem] text-muted">{item.roaster}</span>
                          {/if}
                        </span>
                        <span class="shrink-0 text-[0.8rem] tabular-nums text-muted">{formatGrams(item.amount_g)}</span>
                      </li>
                    {/each}
                  </ul>
                </div>
              {/if}

              <dl class="m-0 mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5 font-ui sm:gap-4">
                <div>
                  <dt class="text-[0.82rem] text-muted">Average bag</dt>
                  <dd class="m-0 mt-0.5 text-[1rem] font-bold whitespace-nowrap text-ink sm:text-[1.15rem]">
                    {formatGrams(report.avgBagGrams)}
                  </dd>
                </div>
                <div>
                  <dt class="text-[0.82rem] text-muted">Active pace</dt>
                  <dd class="m-0 mt-0.5 text-[1rem] font-bold whitespace-nowrap text-ink sm:text-[1.15rem]">
                    {report.avgBagsPerActiveMonth.toLocaleString("en-US", { maximumFractionDigits: 1 })} / mo
                  </dd>
                </div>
                <div>
                  <dt class="text-[0.82rem] text-muted">Active months</dt>
                  <dd class="m-0 mt-0.5 text-[1rem] font-bold whitespace-nowrap text-ink sm:text-[1.15rem]">
                    {report.activeMonths} / 12
                  </dd>
                </div>
              </dl>
            </div>

          {:else if slide.id === "roasters"}
            <div>
              {#if showRoasterTrivia}
                <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                  Who showed up most in {report.year}?
                </h2>
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  You poured from {plural(report.uniqueRoasters, "roaster")} this year. Take a guess before the reveal.
                </p>

                <div class="grid gap-2.5 font-ui">
                  {#each report.roasterTrivia as option (option.id)}
                    <button
                      type="button"
                      class="btn btn-quiet w-full justify-between px-4 text-left font-medium"
                      onclick={() => pickTrivia(option.id)}
                    >
                      <span>{option.name}</span>
                      <span class="text-[0.82rem] font-normal text-muted">Pick</span>
                    </button>
                  {/each}
                </div>

                <div class="mt-3 font-ui">
                  <button
                    type="button"
                    class="inline-flex min-h-11 items-center border-0 bg-transparent px-1 text-[0.88rem] text-muted underline underline-offset-4 hover:text-ink"
                    onclick={() => pickTrivia("skipped")}
                  >
                    Skip straight to the ranking
                  </button>
                </div>
              {:else}
                <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                  {report.topRoasters[0].name} led your rotation
                </h2>
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  {#if triviaVerdict}
                    {triviaVerdict}
                  {:else}
                    {plural(report.uniqueRoasters, "roaster")} across {plural(report.totalBags, "bag")}. {report.roasterStyle}.
                  {/if}
                </p>

                <ol class="m-0 grid list-none gap-3 p-0 font-ui">
                  {#each report.topRoasters as r, idx (r.id)}
                    <li>
                      <div class="px-2 py-2 text-ink">
                        <div class="mb-1.5 flex items-baseline justify-between gap-3">
                          <span class="flex min-w-0 items-baseline gap-2.5">
                            <span class="w-4 shrink-0 text-[0.82rem] tabular-nums text-muted">{idx + 1}</span>
                            <span class={`truncate ${idx === 0 ? "text-[1.05rem] font-semibold" : "text-base font-medium"}`}>
                              {r.name}
                            </span>
                          </span>
                          <span class="shrink-0 text-[0.84rem] text-muted">
                            {plural(r.bags, "bag")} / {formatWeight(r.grams)}
                          </span>
                        </div>
                        <div class="ml-6.5 h-2 overflow-hidden rounded-[4px] bg-sunken">
                          <span
                            class={`rewind-bar-x block h-full rounded-[4px] ${idx === 0 ? "bg-ink" : "bg-ink/40"}`}
                            style={`width: ${(r.bags / maxRoasterBags) * 100}%`}
                          ></span>
                        </div>
                      </div>
                    </li>
                  {/each}
                </ol>
                {#if report.oneOffRoasters > 0 && report.uniqueRoasters > 1}
                  <p class="m-0 mt-5 border-t border-line pt-4 font-ui text-[0.9rem] text-muted">
                    {plural(report.oneOffRoasters, "roaster")} of {report.uniqueRoasters} {report.oneOffRoasters === 1 ? "was a" : "were"} single-bag {report.oneOffRoasters === 1 ? "visit" : "visits"}.
                  </p>
                {/if}
              {/if}
            </div>

          {:else if slide.id === "passport"}
            <div>
              <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                {#if report.uniqueOrigins > 0}
                  {plural(report.uniqueOrigins, "origin")} in your passport
                {:else}
                  Processes &amp; varietals
                {/if}
              </h2>
              {#if report.topOrigins[0]}
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  {report.topOrigins[0].name} was your most-brewed origin ({plural(report.topOrigins[0].bags, "bag")}, {formatWeight(report.topOrigins[0].grams)}).
                </p>
              {/if}

              {#if report.topOrigins.length > 0}
                <div class="grid gap-2.5 font-ui">
                  {#each report.topOrigins as origin, idx (origin.id)}
                    <div class="grid min-h-10 grid-cols-[minmax(6.5rem,9.5rem)_1fr] items-center gap-3 px-2 py-1.5 text-[0.9rem] text-ink">
                      <span class={`truncate ${idx === 0 ? "font-semibold" : ""}`}>{origin.name}</span>
                      <span class="flex items-center gap-2.5">
                        <span
                          class={`rewind-bar-x h-2.5 min-w-[4px] rounded-r-[4px] ${idx === 0 ? "bg-ink" : "bg-ink/40"}`}
                          style={`width: ${(origin.bags / maxOriginBags) * 100}%`}
                        ></span>
                        <span class="text-[0.82rem] tabular-nums text-muted">{origin.bags}</span>
                      </span>
                    </div>
                  {/each}
                </div>
              {/if}

              <div class="mt-6 grid gap-5 border-t border-line pt-5 font-ui sm:grid-cols-2">
                {#if report.topProcesses.length > 0}
                  <div>
                    <h3 class="m-0 mb-2 text-[0.9rem] font-semibold text-muted">Top processes, by bags</h3>
                    <div class="chips">
                      {#each report.topProcesses as proc (proc.id)}
                        <span class="chip chip-plain">
                          {proc.name}
                          <span class="tabular-nums">{proc.bags}</span>
                        </span>
                      {/each}
                    </div>
                  </div>
                {/if}

                {#if report.topVarietals.length > 0}
                  <div>
                    <h3 class="m-0 mb-2 text-[0.9rem] font-semibold text-muted">Top varietals, by bags</h3>
                    <div class="chips">
                      {#each report.topVarietals as varietal (varietal.id)}
                        <span class="chip chip-plain">
                          {varietal.name}
                          <span class="tabular-nums">{varietal.bags}</span>
                        </span>
                      {/each}
                    </div>
                  </div>
                {/if}
              </div>

            </div>

          {:else if slide.id === "flavors"}
            <div>
              <div
                class={`mb-6 rounded-md px-5 py-4 ${
                  report.persona.dominantFamily
                    ? `tone-${FAMILY_TONE[report.persona.dominantFamily]} bg-tone-bg text-tone-fg`
                    : "bg-sunken text-ink"
                }`}
              >
                <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] text-current outline-none">
                  {report.persona.title}
                </h2>
                <p class="m-0 mt-1.5 font-ui text-base text-current">
                  {report.persona.summary}
                </p>
              </div>

              {#if orderedFlavorFamilies.length > 0}
                <div class="mb-2 flex min-h-5 items-center flex-wrap justify-between gap-x-2 font-ui text-[0.8rem] leading-5">
                  <span class="shrink-0 text-muted">Flavor spectrum</span>
                  {#if activeFamilyEntry}
                    <span
                      class={`tone-${FAMILY_TONE[activeFamilyEntry.family]} inline-flex min-w-0 items-center gap-1.5 font-medium text-tone-fg`}
                      role="status"
                      aria-live="polite"
                    >
                      <span class="inline-block size-2 shrink-0 rounded-full" style="background: var(--tone-bar)"></span>
                      <span class="min-w-0">{activeFamilyEntry.label}, {plural(activeFamilyEntry.bags, "bag")} ({activeFamilyEntry.share}%)</span>
                    </span>
                  {:else}
                    <span class="truncate text-muted tabular-nums">{plural(report.uniqueTastingNotes, "tasting note")}</span>
                  {/if}
                </div>
                <div
                  role="group"
                  aria-label={flavorSpectrumAria}
                  class="rewind-bar-x mb-5 flex h-3.5 w-full gap-[2px] overflow-hidden rounded-[4px] bg-surface"
                  onpointerleave={() => (hoveredFamily = null)}
                >
                  {#each orderedFlavorFamilies as fam (fam.family)}
                    {@const dim = activeFamily !== null && activeFamily !== fam.family}
                    <button
                      type="button"
                      class={`tone-${FAMILY_TONE[fam.family]} h-full border-0 p-0 transition-opacity duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent`}
                      style={`width: ${(fam.bags / totalFamilyHits) * 100}%; background: var(--tone-bar); opacity: ${dim ? 0.28 : 1}`}
                      aria-label={`${fam.label}: ${plural(fam.bags, "bag")} (${fam.share}%)`}
                      aria-pressed={pinnedFamily === fam.family}
                      onpointerenter={(e) => {
                        if (e.pointerType === "mouse") hoveredFamily = fam.family;
                      }}
                      onfocus={() => (hoveredFamily = fam.family)}
                      onblur={() => (hoveredFamily = null)}
                      onclick={() => togglePinnedFamily(fam.family)}
                    ></button>
                  {/each}
                </div>

                <p class="muted m-0 mt-3 mb-1 font-ui text-[0.8rem]">Bags with at least one note in each family</p>
                <div role="group" aria-label="Flavor families" class="grid font-ui" onpointerleave={() => (hoveredFamily = null)}>
                  {#each orderedFlavorFamilies as fam (fam.family)}
                    {@const isActive = activeFamily === fam.family}
                    {@const dim = activeFamily !== null && !isActive}
                    <button
                      type="button"
                      class={`tone-${FAMILY_TONE[fam.family]} grid min-h-10 cursor-pointer grid-cols-[minmax(7rem,9.5rem)_1fr] items-center gap-3 rounded-md border-0 px-1.5 py-1.5 text-left font-ui text-[0.88rem] text-ink transition-colors duration-150 motion-reduce:transition-none hover:bg-sunken pointer-coarse:min-h-11 ${isActive ? "bg-sunken" : "bg-transparent"}`}
                      aria-pressed={pinnedFamily === fam.family}
                      onpointerenter={(e) => {
                        if (e.pointerType === "mouse") hoveredFamily = fam.family;
                      }}
                      onfocus={() => (hoveredFamily = fam.family)}
                      onblur={() => (hoveredFamily = null)}
                      onclick={() => togglePinnedFamily(fam.family)}
                    >
                      <span class="chip justify-self-start font-medium">{fam.label}</span>
                      <span class="flex items-center gap-2.5">
                        <span
                          class="rewind-bar-x h-2.5 min-w-[4px] rounded-r-[4px] transition-opacity duration-150 motion-reduce:transition-none"
                          style={`width: ${(fam.bags / maxFamilyBags) * 100}%; background: var(--tone-bar); opacity: ${dim ? 0.28 : 1}`}
                        ></span>
                        <span class="text-[0.82rem] tabular-nums text-muted">{fam.bags}</span>
                      </span>
                    </button>
                  {/each}
                </div>
              {/if}

              {#if activeSeasonsCount >= 2}
                <div class="mt-6 border-t border-line pt-5 font-ui">
                  <h3 class="m-0 mb-3 text-[0.9rem] font-semibold text-muted">Palate across the seasons</h3>
                  <dl class="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {#each report.seasons as s (s.season)}
                      <div>
                        <dt class="text-[0.8rem] text-muted">
                          {s.season}, {plural(s.bags, "bag")}
                        </dt>
                        <dd class="m-0 mt-1">
                          {#if s.dominantFamily && s.dominantLabel}
                            <span class={`chip tone-${FAMILY_TONE[s.dominantFamily]}`}>{s.dominantLabel}</span>
                          {:else}
                            <span class="text-[0.82rem] text-muted">—</span>
                          {/if}
                        </dd>
                      </div>
                    {/each}
                  </dl>
                </div>
              {/if}

              {#if report.topNotes.length > 0}
                <div class="mt-6 border-t border-line pt-5 font-ui">
                  <div class="mb-2.5 flex items-baseline justify-between gap-2">
                    <h3 class="m-0 text-[0.9rem] font-semibold text-muted">Most-tasted notes, by bags</h3>
                    <span class="text-[0.8rem] tabular-nums text-muted">{plural(report.uniqueTastingNotes, "unique note")}</span>
                  </div>
                  <div class="chips">
                    {#each report.topNotes as note (note.id)}
                      <span class={`chip ${note.family ? `tone-${FAMILY_TONE[note.family]}` : "chip-plain"}`}>
                        {note.name}
                        <span class="tabular-nums">{note.bags}</span>
                      </span>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>

          {:else if slide.id === "vault"}
            <div>
              <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                How the bags moved
              </h2>
              <p class="mt-2 mb-6 font-ui text-base text-muted">
                {plural(report.states.empty, "bag")} finished so far; {plural(report.totalBags - report.states.empty, "bag")} still on hand from {report.year}.
              </p>

              <div
                role="img"
                aria-label={stateBarAria}
                class="rewind-bar-x mb-3 flex h-3 w-full overflow-hidden rounded-[4px] bg-sunken"
              >
                {#each stateOrder as st (st)}
                  {#if report.states[st] > 0}
                    <span
                      class="h-full"
                      style={`width: ${(report.states[st] / report.totalBags) * 100}%; background: var(--color-mark-${st})`}
                      title={`${STATE_LABEL[st]}: ${report.states[st]}`}
                    ></span>
                  {/if}
                {/each}
              </div>

              <div class="chips mb-6">
                {#each stateOrder as st (st)}
                  {#if report.states[st] > 0}
                    <span class={`chip tone-${STATE_TONE[st]}`}>
                      {STATE_LABEL[st]}
                      <span class="tabular-nums">{report.states[st]}</span>
                    </span>
                  {/if}
                {/each}
              </div>

              <dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-5 font-ui sm:grid-cols-3">
                <div>
                  <dt class="text-[0.82rem] text-muted">Bags frozen</dt>
                  <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink">
                    {report.frozenBagsCount}
                  </dd>
                  {#if report.totalFreezeCycles > 0}
                    <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
                      {plural(report.totalFreezeCycles, "cycle")}, {plural(report.totalDaysFrozen, "day")} frozen
                    </dd>
                  {/if}
                </div>

                <div>
                  <dt class="text-[0.82rem] text-muted">Average rest (on hand)</dt>
                  <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink">
                    {report.avgDaysRested !== null ? plural(report.avgDaysRested, "day") : "—"}
                  </dd>
                  <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
                    {report.avgDaysRested !== null ? "Across current active bags" : "Not enough bags on hand"}
                  </dd>
                </div>

                {#if report.restAtOpen}
                  <div>
                    <dt class="text-[0.82rem] text-muted">Typical rest at opening</dt>
                    <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink">
                      {plural(report.restAtOpen.median, "day")}
                    </dd>
                    <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
                      Median across {plural(report.restAtOpen.count, "bag")}
                    </dd>
                  </div>
                {/if}

                {#if report.daysToFinish}
                  <div>
                    <dt class="text-[0.82rem] text-muted">Typical days to finish</dt>
                    <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink">
                      {plural(report.daysToFinish.median, "day")}
                    </dd>
                    <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
                      Median across {plural(report.daysToFinish.count, "bag")}
                    </dd>
                  </div>
                {/if}

                <div class={caffeineSpan}>
                  <dt class="text-[0.82rem] text-muted">Caffeine</dt>
                  <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink">
                    {Math.round((report.caffeine.regular / report.totalBags) * 100)}% full caffeine
                  </dd>
                  <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
                    {#if report.caffeine.decaf > 0 || report.caffeine.low_caf > 0}
                      {report.caffeine.decaf > 0 ? `${report.caffeine.decaf} decaf` : ""}{report.caffeine.decaf > 0 && report.caffeine.low_caf > 0 ? ", " : ""}{report.caffeine.low_caf > 0 ? `${report.caffeine.low_caf} low-caf` : ""}{report.caffeine.topDecafMethod ? ` (${report.caffeine.topDecafMethod})` : ""}
                    {:else}
                      All full-caffeine lots
                    {/if}
                  </dd>
                </div>
              </dl>
            </div>

          {:else if slide.id === "spend" && spend}
            <div>
              <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                {formatMoney(Math.round(spend.total / 100) * 100, { whole: true })}{spend.pricedBags < report.totalBags
                  ? ` across ${plural(spend.pricedBags, "priced bag")}`
                  : ` on coffee in ${report.year}`}
              </h2>
              <p class="mt-2 mb-6 font-ui text-base text-muted">
                Across {plural(spend.orders, "order")}, at {formatMoney(spend.per100)} per 100g on average.
              </p>
              <dl class="m-0 divide-y divide-line border-t border-line font-ui [&>div:last-child]:pb-0">
                {#each [["Best value", spend.best], ["Priciest per 100g", spend.priciest?.id === spend.best?.id ? null : spend.priciest]] as const as [label, bag] (label)}
                  {#if bag}
                    <div class="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                      <div class="min-w-0">
                        <dt class="text-[0.8rem] text-muted">{label}</dt>
                        <dd class="m-0 mt-0.5 flex flex-wrap items-baseline gap-x-2">
                          <a href={route(`/bags/${bag.id}`)} class="font-semibold text-ink no-underline hover:text-accent hover:underline">{bag.name}</a>
                          {#if bag.roaster && bag.name !== bag.roaster}<span class="text-[0.84rem] text-muted">{bag.roaster}</span>{/if}
                        </dd>
                      </div>
                      <dd class="m-0 shrink-0 text-left sm:text-right">
                        <span class="font-semibold text-ink">{formatMoney(bag.cost_per_100g_cents ?? 0)} / 100g</span>
                        <span class="ml-2 text-[0.82rem] text-muted sm:ml-0 sm:block">{formatMoney(bag.cost_cents, { whole: true })} for {formatGrams(bag.amount_g)}</span>
                      </dd>
                    </div>
                  {/if}
                {/each}
                {#if topSpend}
                  <div class="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <div class="min-w-0">
                      <dt class="text-[0.8rem] text-muted">Most spent with</dt>
                      <dd class="m-0 mt-0.5 font-semibold text-ink">{topSpend.name}</dd>
                    </div>
                    <dd class="m-0 shrink-0 text-left sm:text-right">
                      <span class="font-semibold text-ink">{formatMoney(topSpend.cents, { whole: true })}</span>
                      {#if avgRoasterSpend > 0}<span class="ml-2 text-[0.82rem] text-muted sm:ml-0 sm:block">{formatMoney(Math.round((topSpend.cents - avgRoasterSpend) / 100) * 100, { whole: true })} above average</span>{/if}
                    </dd>
                  </div>
                {/if}
              </dl>
            </div>

          {:else if slide.id === "superlatives"}
            <div>
              <h2 tabindex="-1" class="m-0 text-[clamp(1.45rem,4vw,1.85rem)] leading-[1.15] tracking-[-0.02em] outline-none">
                Standout bags of {report.year}
              </h2>
              <p class="mt-2 mb-5 font-ui text-base text-muted">
                Records from this year, from the first roast to the longest freeze.
              </p>

              <dl class="m-0 divide-y divide-line border-t border-line font-ui [&>div:last-child]:pb-0">
                {#each highlightRows as row (row.label)}
                  <div class="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <div class="min-w-0">
                      <dt class="text-[0.8rem] text-muted">{row.label}</dt>
                      <dd class="m-0 mt-0.5 flex flex-wrap items-baseline gap-x-2">
                        <a href={route(`/bags/${row.item.id}`)} class="font-semibold text-ink no-underline hover:text-accent hover:underline">
                          {row.item.name}
                        </a>
                        {#if row.item.roaster && row.item.name !== row.item.roaster}
                          <span class="text-[0.84rem] text-muted">{row.item.roaster}</span>
                        {/if}
                      </dd>
                    </div>
                    <dd class="m-0 shrink-0 text-left sm:text-right">
                      <span class="font-semibold text-ink">{row.item.metric}</span>
                      {#if row.item.detail}<span class="ml-2 text-[0.8rem] text-muted sm:ml-0 sm:block sm:text-[0.82rem]">{row.item.detail}</span>{/if}
                    </dd>
                  </div>
                {/each}
                {#if report.busiestRoastDay}
                  <div class="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <div class="min-w-0">
                      <dt class="text-[0.8rem] text-muted">Busiest roast day</dt>
                      <dd class="m-0 mt-0.5 font-semibold text-ink">
                        {formatDate(report.busiestRoastDay.date)}
                      </dd>
                    </div>
                    <dd class="m-0 shrink-0 text-left sm:text-right">
                      <span class="font-semibold tabular-nums text-ink">{plural(report.busiestRoastDay.bags, "bag")}</span>
                      <span class="ml-2 text-[0.8rem] text-muted sm:ml-0 sm:block sm:text-[0.82rem]">
                        {formatWeight(report.busiestRoastDay.grams)} roasted on one day
                      </span>
                    </dd>
                  </div>
                {/if}
              </dl>
            </div>

          {:else if slide.id === "keepsake"}
            <div>
              <div class="border-b border-line pb-4">
                <h2 tabindex="-1" class="m-0 text-[clamp(1.5rem,4.5vw,2rem)] leading-[1.1] tracking-[-0.025em] outline-none">
                  {report.year} Tasting Card
                </h2>
                <div class="mt-2">
                  <span
                    class={`chip font-medium ${
                      report.persona.dominantFamily ? `tone-${FAMILY_TONE[report.persona.dominantFamily]}` : "chip-plain"
                    }`}
                  >
                    {report.persona.title}
                  </span>
                </div>
              </div>

              {#if hasHouseLot}
                <div class="mt-5 font-ui">
                  <h3 class="m-0 mb-2.5 text-base font-semibold text-ink">
                    If {report.year} were a single bag
                  </h3>
                  <div class="rounded-md border border-line bg-sunken px-4 py-4 sm:px-5">
                    {#if report.topRoasters[0] && report.topRoasters[0].name !== lotHeadline}
                      <div class="text-[0.88rem] font-medium text-muted">{report.topRoasters[0].name}</div>
                    {/if}
                    <div class="mt-0.5 text-[clamp(1.18rem,4vw,1.45rem)] leading-snug font-bold tracking-[-0.015em] text-ink">
                      {lotHeadline}
                    </div>
                    {#if report.topNotes.length > 0}
                      <div class="chips mt-3">
                        {#each report.topNotes.slice(0, 4) as note (note.id)}
                          <span class={`chip ${note.family ? `tone-${FAMILY_TONE[note.family]}` : "chip-plain"}`}>
                            {note.name}
                          </span>
                        {/each}
                      </div>
                    {/if}
                  </div>
                </div>
              {/if}

              <div class="mt-6 font-ui">
                <dl class="m-0 grid grid-cols-3 gap-2.5 sm:gap-4">
                  <div>
                    <dt class="text-[0.8rem] text-muted">Bags logged</dt>
                    <dd class="m-0 mt-0.5 text-[clamp(1.18rem,4.5vw,1.5rem)] leading-tight font-bold whitespace-nowrap text-ink">
                      {report.totalBags.toLocaleString("en-US")}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-[0.8rem] text-muted">Total coffee</dt>
                    <dd class="m-0 mt-0.5 text-[clamp(1.18rem,4.5vw,1.5rem)] leading-tight font-bold whitespace-nowrap text-ink">
                      {formatWeight(report.totalGrams)}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-[0.8rem] text-muted">Est. cups (15g)</dt>
                    <dd class="m-0 mt-0.5 text-[clamp(1.18rem,4.5vw,1.5rem)] leading-tight font-bold whitespace-nowrap text-ink">
                      ~{report.estimatedCups.toLocaleString("en-US")}
                    </dd>
                  </div>
                </dl>

                <dl class="m-0 mt-5 grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-4">
                  <div>
                    <dt class="text-[0.8rem] text-muted">Roasters</dt>
                    <dd class="m-0 mt-0.5 font-semibold tabular-nums text-ink">{report.uniqueRoasters.toLocaleString("en-US")}</dd>
                  </div>
                  <div>
                    <dt class="text-[0.8rem] text-muted">Origins</dt>
                    <dd class="m-0 mt-0.5 font-semibold tabular-nums text-ink">{report.uniqueOrigins.toLocaleString("en-US")}</dd>
                  </div>
                  <div>
                    <dt class="text-[0.8rem] text-muted">Peak month</dt>
                    <dd class="m-0 mt-0.5 font-semibold text-ink">
                      {report.peakMonth ? `${report.peakMonth.label}, ${plural(report.peakMonth.bags, "bag")}` : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-[0.8rem] text-muted">Finished</dt>
                    <dd class="m-0 mt-0.5 font-semibold tabular-nums text-ink">{report.states.empty} / {report.totalBags}</dd>
                  </div>
                </dl>
              </div>

              {#if orderedFlavorFamilies.length > 0}
                <div class="mt-6 border-t border-line pt-5 font-ui">
                  <div class="mb-2 flex min-h-5 items-center flex-wrap justify-between gap-x-2 text-[0.8rem] leading-5">
                    <span class="shrink-0 text-muted">Flavor spectrum</span>
                    {#if activeFamilyEntry}
                      <span
                        class={`tone-${FAMILY_TONE[activeFamilyEntry.family]} inline-flex min-w-0 items-center gap-1.5 font-medium text-tone-fg`}
                        role="status"
                        aria-live="polite"
                      >
                        <span class="inline-block size-2 shrink-0 rounded-full" style="background: var(--tone-bar)"></span>
                        <span class="min-w-0">{activeFamilyEntry.label}, {plural(activeFamilyEntry.bags, "bag")} ({activeFamilyEntry.share}%)</span>
                      </span>
                    {:else}
                      <span class="truncate text-muted tabular-nums">{plural(report.uniqueTastingNotes, "tasting note")}</span>
                    {/if}
                  </div>
                  <div
                    role="group"
                    aria-label={flavorSpectrumAria}
                    class="rewind-bar-x flex h-3 w-full gap-[2px] overflow-hidden rounded-[4px] bg-surface"
                    onpointerleave={() => (hoveredFamily = null)}
                  >
                    {#each orderedFlavorFamilies as fam (fam.family)}
                      {@const dim = activeFamily !== null && activeFamily !== fam.family}
                      <button
                        type="button"
                        class={`tone-${FAMILY_TONE[fam.family]} h-full border-0 p-0 transition-opacity duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent`}
                        style={`width: ${(fam.bags / totalFamilyHits) * 100}%; background: var(--tone-bar); opacity: ${dim ? 0.28 : 1}`}
                        aria-label={`${fam.label}: ${plural(fam.bags, "bag")} (${fam.share}%)`}
                        aria-pressed={pinnedFamily === fam.family}
                        onpointerenter={(e) => {
                          if (e.pointerType === "mouse") hoveredFamily = fam.family;
                        }}
                        onfocus={() => (hoveredFamily = fam.family)}
                        onblur={() => (hoveredFamily = null)}
                        onclick={() => togglePinnedFamily(fam.family)}
                      ></button>
                    {/each}
                  </div>
                  <div role="group" aria-label="Flavor families" class="mt-2.5 flex flex-wrap gap-1.5" onpointerleave={() => (hoveredFamily = null)}>
                    {#each orderedFlavorFamilies as fam (fam.family)}
                      {@const isActive = activeFamily === fam.family}
                      {@const dim = activeFamily !== null && !isActive}
                      <button
                        type="button"
                        class={`tone-${FAMILY_TONE[fam.family]} inline-flex items-center gap-1.5 rounded bg-tone-bg px-2 py-0.5 text-[0.82rem] text-tone-fg transition-all duration-150 motion-reduce:transition-none`}
                        style={`opacity: ${dim ? 0.45 : 1}; outline: ${isActive ? "1.5px solid var(--tone-bar)" : "1px solid transparent"}`}
                        aria-pressed={pinnedFamily === fam.family}
                        onpointerenter={(e) => {
                          if (e.pointerType === "mouse") hoveredFamily = fam.family;
                        }}
                        onfocus={() => (hoveredFamily = fam.family)}
                        onblur={() => (hoveredFamily = null)}
                        onclick={() => togglePinnedFamily(fam.family)}
                      >
                        <span class="inline-block size-2 shrink-0 rounded-full" style="background: var(--tone-bar)"></span>
                        <span class="font-medium">{fam.label}</span>
                        <span class="tabular-nums opacity-75">{fam.share}%</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}

              <div class="mt-6 flex items-center justify-between gap-2 border-t border-line pt-4 font-ui text-[0.8rem] text-muted">
                <picture>
                  <source media="(prefers-color-scheme: dark)" srcset="/brand/wordmark-reversed.svg" />
                  <img src="/brand/wordmark.svg" width="105" height="22" alt="Off Roast" class="block h-[1.35rem] w-auto" />
                </picture>
                <span>offroast.app</span>
              </div>
            </div>
          {/if}
        </article>
      {/each}
    </section>

    {#if viewAll || activeSlide?.id === "keepsake"}
      <div class="mt-4 font-ui">
        <div class={`grid gap-2.5 sm:flex sm:flex-wrap sm:items-center ${canShare ? "grid-cols-2" : "grid-cols-2"}`}>
          {#if canShare}
            <button type="button" class="btn col-span-2 sm:col-span-1" disabled={sharing} aria-busy={sharing} onclick={sharePng}>
              {sharing ? "Preparing image…" : "Share card"}
            </button>
            <button type="button" class="btn btn-quiet" disabled={downloading} aria-busy={downloading} onclick={downloadPng}>
              {downloading ? "Saving…" : "Download PNG"}
            </button>
          {:else}
            <button type="button" class="btn" disabled={downloading} aria-busy={downloading} onclick={downloadPng}>
              {downloading ? "Saving PNG…" : "Download PNG"}
            </button>
          {/if}
          <button type="button" class="btn btn-quiet" onclick={copySummary}>
            Copy summary
          </button>
          <a href={route("/")} class="col-span-2 inline-flex min-h-11 items-center justify-center text-[0.88rem] text-muted no-underline hover:text-ink hover:underline sm:ml-auto sm:col-span-1">
            Back to queue
          </a>
        </div>

        <p role="status" aria-live="polite" class="note mt-2 min-h-[1.35rem] text-[0.9rem] text-muted">
          {statusMessage}
        </p>
        {#if actionError}
          <p role="alert" class="note note-error mt-1 text-[0.9rem]">
            {actionError}
          </p>
        {/if}
        {#if showCopyFallback}
          <div class="mt-2.5 grid gap-2">
            <textarea
              readonly
              rows="5"
              aria-label="Rewind summary text"
              class="field h-auto py-2 text-[0.85rem]"
              value={formatRewindText(report)}
              onclick={(e) => e.currentTarget.select()}
            ></textarea>
            <button type="button" class="btn btn-quiet btn-small justify-self-start" onclick={() => (showCopyFallback = false)}>
              Dismiss
            </button>
          </div>
        {/if}
      </div>
    {/if}

  </div>
{/if}

<style>
  @keyframes rewind-in-next {
    from {
      opacity: 0;
      transform: translateX(16px);
    }
    to {
      opacity: 1;
      transform: translateX(0);
    }
  }

  @keyframes rewind-in-prev {
    from {
      opacity: 0;
      transform: translateX(-16px);
    }
    to {
      opacity: 1;
      transform: translateX(0);
    }
  }

  @keyframes rewind-grow-x {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }

  @keyframes rewind-grow-y {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }

  .rewind-enter-next {
    animation: rewind-in-next 220ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  .rewind-enter-prev {
    animation: rewind-in-prev 220ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  .rewind-bar-x {
    transform-origin: left center;
    animation: rewind-grow-x 380ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  .rewind-bar-y {
    transform-origin: bottom center;
    animation: rewind-grow-y 380ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  @keyframes rewind-stat-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  .rewind-cover :global(.rewind-stat) {
    animation: rewind-stat-in 420ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
  }
  .rewind-cover dl > div:nth-child(2) :global(.rewind-stat) { animation-delay: 80ms; }
  .rewind-cover dl > div:nth-child(3) :global(.rewind-stat) { animation-delay: 160ms; }
  .rewind-cover dl > div:nth-child(4) :global(.rewind-stat) { animation-delay: 240ms; }

  @media (prefers-reduced-motion: reduce) {
    .rewind-enter-next,
    .rewind-enter-prev,
    .rewind-bar-x,
    .rewind-bar-y,
    .rewind-cover :global(.rewind-stat) {
      animation: none;
    }
  }
</style>
