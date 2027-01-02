<script lang="ts">
  import { WORDMARK } from "../shared/brand";
  import { demo, route } from "../lib/client";
  import { keyboardShortcutsEnabled, onKeyboardShortcutsChange } from "../lib/shortcuts";
  import Icon from "./Icon.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { focusElement, restoreFocus } from "../lib/focus";
  import { buildRewindReceipt, formatRewindText, GRAMS_PER_CUP, type BagHighlight, type RewindReport } from "../lib/rewind";
  import { canShareRewindCard, downloadRewindCardPng, shareRewindCardPng, TONE_HEX } from "../lib/rewind-card";
  import { compareFamilies, FAMILY_LABEL, FAMILY_TONE, formatDate, formatGrams, formatWeight, plural, STATE_LABEL, STATE_TONE } from "../lib/ui";
  import type { BagState } from "../shared/rest";
  import type { Family } from "../shared/schemas";
  import type { SpendView } from "../lib/db/pricing";
  import { DEFAULT_CURRENCY, formatMoney, formatWholeMoney } from "../shared/cost";

  type SlideId = "cover" | "rhythm" | "roasters" | "passport" | "flavors" | "vault" | "spend" | "superlatives" | "keepsake";

  interface SlideDef {
    id: SlideId;
    label: string;
  }

  let { report, spend = null, currency = DEFAULT_CURRENCY }: { report: RewindReport; spend?: SpendView | null; currency?: string } = $props();
  const avgRoasterSpend = $derived(
    spend && spend.roasterSpend.length > 1 ? spend.roasterSpend.reduce((n, r) => n + r.cents, 0) / spend.roasterSpend.length : 0,
  );
  const topSpend = $derived(spend?.roasterSpend.find((r) => r.name !== "No roaster"));

  const stateOrder: BagState[] = ["empty", "open", "sealed", "frozen"];
  const triviaStorageKey = $derived(`${demo ? "demo:" : ""}offroast-rewind-trivia-${report.year}`);

  const yearMark = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    const start = Date.UTC(y, 0, 1);
    return ((Date.UTC(y, m - 1, d) - start) / (Date.UTC(y + 1, 0, 1) - start)) * 100;
  };

  const yearMoments = $derived.by(() => {
    const h = report.highlights;
    const items: { label: string; date: string; name: string; href?: string; roaster?: string | null; detail?: string }[] = [];
    for (const [label, item] of [["First of the year", h.firstBag], ["Latest addition", h.latestBag]] as const) {
      if (item?.date) items.push({ label, date: item.date, name: item.name, href: route(`/bags/${item.id}`), roaster: item.roaster });
    }
    if (report.busiestRoastDay) {
      items.push({
        label: "Busiest roast day",
        date: report.busiestRoastDay.date,
        name: plural(report.busiestRoastDay.bags, "bag"),
        detail: `${formatWeight(report.busiestRoastDay.grams)} roasted on one day`,
      });
    }
    return items.sort((a, b) => a.date.localeCompare(b.date));
  });

  const momentMarks = $derived.by(() => {
    const marks: { key: string; start: number; end: number }[] = [];
    for (const moment of yearMoments) {
      const at = yearMark(moment.date);
      const last = marks.at(-1);
      if (last && at - last.end < 2.5) last.end = at;
      else marks.push({ key: moment.label, start: at, end: at });
    }
    return marks.map((m) => ({ key: m.key, at: (m.start + m.end) / 2, span: m.end - m.start }));
  });

  const recordRows = $derived.by(() => {
    const h = report.highlights;
    const items: { label: string; item: BagHighlight }[] = [];
    if (h.heaviestBag) items.push({ label: "Biggest bag", item: h.heaviestBag });
    if (h.smallestBag) items.push({ label: "Smallest micro-lot", item: h.smallestBag });
    if (h.longestRestedBag) items.push({ label: "Most patient rest", item: h.longestRestedBag });
    if (h.deepestFreezeBag) items.push({ label: "Deepest freeze", item: h.deepestFreezeBag });
    if (h.fastestFinishBag) items.push({ label: "Fastest finish", item: h.fastestFinishBag });
    if (h.mostComplexBag) items.push({ label: "Most tasting notes", item: h.mostComplexBag });
    return items;
  });

  const vaultCount = $derived(3 + Number(Boolean(report.restAtOpen)) + Number(Boolean(report.daysToFinish)));
  const vaultCell = (index: number) => {
    const wide = vaultCount === 4 || (vaultCount === 5 && index >= 3);
    const last = index === vaultCount - 1 && vaultCount % 2 === 1;
    return `${last ? "col-span-2" : ""} ${wide ? "sm:col-span-3" : "sm:col-span-2"}`;
  };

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
    if (yearMoments.length + recordRows.length >= 2) list.push({ id: "superlatives", label: "Highlights" });
    list.push({ id: "keepsake", label: "Receipt" });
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
  let shortcutsEnabled = $state(keyboardShortcutsEnabled());

  let downloading = $state(false);
  let sharing = $state(false);
  let canShare = $state(false);
  let statusMessage = $state("");
  let actionError = $state("");
  let showCopyFallback = $state(false);
  let shareReceiptBtn = $state<HTMLButtonElement>();
  let saveReceiptBtn = $state<HTMLButtonElement>();
  let copySummaryBtn = $state<HTMLButtonElement>();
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
    shortcutsEnabled = keyboardShortcutsEnabled();
    hydrated = true;
    const unsubscribeShortcuts = onKeyboardShortcutsChange((value) => {
      shortcutsEnabled = value;
    });
    return () => {
      unsubscribeShortcuts();
      clearTimeout(statusTimer);
    };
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
  const flavorStatus = $derived(
    activeFamilyEntry ? `${activeFamilyEntry.label}, ${plural(activeFamilyEntry.bags, "bag")}` : "",
  );
  const togglePinnedFamily = (fam: Family) => {
    pinnedFamily = pinnedFamily === fam ? null : fam;
    hoveredFamily = null;
  };
  const activeSeasonsCount = $derived(report.seasons.filter((s) => s.bags > 0).length);
  const receipt = $derived(buildRewindReceipt(report, spend?.total ?? null, currency));
  const pace = $derived.by(() => {
    const first = report.highlights.firstBag?.date;
    const last = report.highlights.latestBag?.date;
    if (!first || !last || report.totalBags < 3) return null;
    const days = Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000) + 1;
    if (days < 14) return null;
    const cups = report.estimatedCups / days;
    const every = days / report.totalBags;
    const stats = [
      { label: "Cups a day", value: `~${cups >= 10 ? Math.round(cups) : cups.toFixed(1).replace(/\.0$/, "")}`, note: "At 15g a cup" },
      { label: "A new bag every", value: every < 1.5 ? "Day" : `${Math.round(every)} days`, note: `${plural(report.totalBags, "bag")} in ${plural(days, "day")}` },
      { label: "Coffee a week", value: formatGrams(Math.round(report.totalGrams / (days / 7))), note: "Averaged over the year" },
    ];
    if (spend && spend.per100 > 0) {
      stats.push({
        label: "Cost per cup",
        value: formatMoney(Math.round((spend.per100 * GRAMS_PER_CUP) / 100), { currency }),
        note: spend.pricedBags < report.totalBags ? `From ${plural(spend.pricedBags, "priced bag")}` : "From the prices you logged",
      });
    }
    return stats;
  });

  const flavorSpectrumAria = $derived.by(() => {
    if (!orderedFlavorFamilies.length) return "Flavor spectrum";
    const summary = orderedFlavorFamilies
      .map((f) => `${f.label} ${plural(f.bags, "bag")}`)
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

  async function focusSlideHeading(revealControls: boolean) {
    await tick();
    if (revealControls && controlsEl && controlsEl.getBoundingClientRect().top < 0) {
      controlsEl.scrollIntoView({ block: "start" });
    }
    focusElement(deckEl?.querySelector<HTMLElement>("article h2[tabindex='-1']"));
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

  function closeMonth() {
    const month = selectedMonth;
    selectedMonth = null;
    void restoreFocus(() => (month !== null ? deckEl?.querySelector<HTMLElement>(`[data-month-btn="${month}"]`) : null));
  }

  function dismissCopyFallback() {
    showCopyFallback = false;
    void restoreFocus(() => copySummaryBtn);
  }

  function onKeydown(event: KeyboardEvent) {
    if (viewAll || slides.length === 0) return;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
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
    } else if (
      event.key === " " &&
      shortcutsEnabled &&
      !(target instanceof Element && target.closest("button, a, summary, [role='button'], [role='link'], [role='switch']"))
    ) {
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
    const text = formatRewindText(report, spend?.total ?? null, currency);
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
    const hadFocus = Boolean(saveReceiptBtn && document.activeElement === saveReceiptBtn);
    downloading = true;
    actionError = "";
    try {
      await downloadRewindCardPng(report, spend?.total ?? null, currency);
      flashStatus(`Saved off-roast-rewind-${report.year}.png.`);
    } catch {
      actionError = "Could not make the receipt image in this browser. Try Copy summary instead.";
    } finally {
      downloading = false;
      if (hadFocus && document.activeElement === document.body) {
        void restoreFocus(() => saveReceiptBtn);
      }
    }
  }

  async function sharePng() {
    if (sharing) return;
    const hadFocus = Boolean(shareReceiptBtn && document.activeElement === shareReceiptBtn);
    sharing = true;
    actionError = "";
    try {
      const shared = await shareRewindCardPng(report, spend?.total ?? null, currency);
      if (shared) flashStatus("Receipt shared.");
    } catch {
      actionError = "Could not open the share sheet. Try Save receipt instead.";
    } finally {
      sharing = false;
      if (hadFocus && document.activeElement === document.body) {
        void restoreFocus(() => shareReceiptBtn);
      }
    }
  }
</script>

{#snippet receiptLine(label: string, value: string)}
  <div class="flex items-baseline justify-between gap-[2ch] py-px">
    <dt class="shrink-0">{label}</dt>
    <dd class="m-0 min-w-0 text-right wrap-break-word">{value}</dd>
  </div>
{/snippet}

{#snippet ledgerRow(row: { label: string; name: string; href?: string; roaster?: string | null; metric: string; detail?: string })}
  <div class="rewind-ledger-row">
    <dt class="rewind-ledger-label">{row.label}</dt>
    <dd class="m-0 min-w-0">
      {#if row.href}
        <a href={row.href} class="font-semibold text-ink no-underline hover:text-accent hover:underline">{row.name}</a>
      {:else}
        <span class="font-semibold text-ink">{row.name}</span>
      {/if}
      {#if row.roaster && row.roaster !== row.name}
        <span class="block text-label text-muted">{row.roaster}</span>
      {/if}
    </dd>
    <dd class="m-0 text-right">
      <span class="font-semibold whitespace-nowrap text-ink">{row.metric}</span>
      {#if row.detail}<span class="block text-label text-muted">{row.detail}</span>{/if}
    </dd>
  </div>
{/snippet}

<svelte:window onkeydown={onKeydown} />

<div class="page-head mx-auto w-full max-w-[44rem]">
  <h1 class="page-title">Off Roast Rewind</h1>
  {#if report.totalBags > 0}
    <button type="button" role="switch" aria-checked={viewAll} class="view-switch" onclick={() => (viewAll = !viewAll)}>
      <span class="view-switch-track" aria-hidden="true"><span class="view-switch-knob"></span></span>
      All cards
    </button>
  {/if}
</div>

{#if report.totalBags === 0}
  <section class="mx-auto w-full max-w-[38rem] rounded-md border border-line bg-surface p-7 font-ui">
    <h2 class="rewind-heading m-0">No bags logged in {report.year}</h2>
    <p class="mt-2 mb-5 text-muted">
      Off Roast Rewind builds your year from roast dates (or log dates when a roast date isn't set). Add a bag from {report.year} or switch to another year to see its Rewind.
    </p>
    <div class="flex flex-wrap gap-2.5">
      <a class="btn" href={route("/add")}>Add bag</a>
      {#each report.availableYears.filter((y) => y !== report.year) as otherYear (otherYear)}
        <a class="btn btn-quiet" href={route(`/rewind?year=${otherYear}`)}>View {otherYear}</a>
      {/each}
    </div>
  </section>
{:else}
  <div bind:this={deckEl} class="mx-auto w-full max-w-[44rem]">
    {#if report.availableYears.length > 1}
      <div class="mb-4 flex flex-wrap items-center gap-1.5 font-ui" role="group" aria-label="Choose year">
        {#each report.availableYears as y (y)}
          <a
            href={route(`/rewind?year=${y}`)}
            aria-current={y === report.year ? "page" : undefined}
            class="inline-flex min-h-[2.1rem] items-center rounded-md border border-line bg-surface px-3 text-ui tabular-nums text-muted no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink pointer-coarse:min-h-11"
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

        <span class="inline-flex items-center justify-center gap-2 text-ui whitespace-nowrap tabular-nums text-muted" aria-live="polite">
          <span>{index + 1} / {slides.length}</span>
          {#if activeSlide}
            <span class="sr-only sm:not-sr-only text-ink/80">{activeSlide.label}</span>
          {/if}
        </span>

        <button
          type="button"
          class={`${index === slides.length - 1 ? "btn btn-quiet" : "btn"} justify-self-end`}
          aria-keyshortcuts={index === slides.length - 1 ? undefined : shortcutsEnabled ? "ArrowRight Space" : "ArrowRight"}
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
          class={`rewind-card min-w-0 rounded-md border p-6 sm:p-8 ${slide.id === "cover" ? "rewind-cover" : "border-line bg-surface"} ${
            !viewAll ? (direction > 0 ? "rewind-enter-next" : "rewind-enter-prev") : ""
          }`}
          aria-label={slide.label}
        >
          {#if slide.id === "cover"}
            <div class="flex flex-col justify-between gap-7">
              <div>
                <div class="-ml-[0.06em] text-rewind-year leading-[0.82] font-black tracking-[-0.06em] tabular-nums">
                  {report.year}
                </div>
                <h2 tabindex="-1" class="rewind-cover-heading mt-5 mb-2 rewind-heading outline-none">
                  Your year on the counter
                </h2>
                <p class="rewind-cover-muted m-0 max-w-[54ch] font-ui text-body">
                  {plural(report.uniqueRoasters, "roaster")} and {plural(report.uniqueOrigins, "origin")} logged across {plural(report.activeMonths, "month")}.
                </p>
              </div>

              <dl class="rewind-cover-stats m-0 grid grid-cols-2 gap-x-6 gap-y-5 border-t pt-6 sm:grid-cols-4">
                <div>
                  <dt class="rewind-cover-muted font-ui text-label">Bags logged</dt>
                  <dd class="rewind-stat m-0 mt-1 text-rewind-figure leading-tight font-bold whitespace-nowrap">
                    {report.totalBags.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt class="rewind-cover-muted font-ui text-label">Total coffee</dt>
                  <dd class="rewind-stat m-0 mt-1 text-rewind-figure leading-tight font-bold whitespace-nowrap">
                    {formatWeight(report.totalGrams)}
                  </dd>
                </div>
                <div>
                  <dt class="rewind-cover-muted font-ui text-label">Est. cups (15g)</dt>
                  <dd class="rewind-stat m-0 mt-1 text-rewind-figure leading-tight font-bold whitespace-nowrap">
                    ~{report.estimatedCups.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt class="rewind-cover-muted font-ui text-label">Tasting notes</dt>
                  <dd class="rewind-stat m-0 mt-1 text-rewind-figure leading-tight font-bold whitespace-nowrap">
                    {report.uniqueTastingNotes.toLocaleString("en-US")}
                  </dd>
                </div>
              </dl>
            </div>

          {:else if slide.id === "rhythm"}
            <div>
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                {#if report.peakMonth}
                  {report.peakMonth.fullLabel} was your biggest month
                {:else}
                  Your coffee calendar
                {/if}
              </h2>
              {#if report.peakMonth}
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  {plural(report.peakMonth.bags, "bag")} ({formatWeight(report.peakMonth.grams)}) in {report.peakMonth.fullLabel}, your busiest month.
                  {report.activeMonths === 12 ? "You logged coffee every month." : `You logged coffee in ${report.activeMonths} of 12 months.`}
                  Tap any month to inspect its bags.
                </p>
              {/if}

              <div class="pb-1">
                <div class="grid grid-cols-12 items-end gap-1 sm:gap-2" role="group" aria-label="Monthly bag count chart from January to December">
                  {#each report.months as m (m.month)}
                    {const isPeak = $derived(report.peakMonth?.month === m.month && m.bags > 0)}
                    {const isSelected = $derived(selectedMonth === m.month)}
                    {const pct = $derived(m.bags > 0 ? Math.max(10, Math.round((m.bags / maxMonthBags) * 100)) : 0)}
                    {#if m.bags > 0}
                      <button
                        type="button"
                        data-month-btn={m.month}
                        class="group flex min-w-0 flex-col-reverse items-center gap-1.5 border-0 bg-transparent p-0 font-ui"
                        aria-expanded={isSelected}
                        aria-controls={isSelected ? "rewind-month-panel" : undefined}
                        onclick={() => toggleMonth(m.month)}
                      >
                        <span class={`text-micro ${isSelected ? "font-semibold text-accent" : isPeak ? "font-semibold text-ink" : "text-muted"}`}>
                          <span aria-hidden="true"><span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span></span><span class="sr-only">{m.fullLabel}:</span>
                        </span>
                        <span
                          aria-hidden="true"
                          class={`flex h-36 w-full items-end rounded-t-[4px] transition-colors duration-100 motion-reduce:transition-none ${isSelected ? "bg-sunken ring-1 ring-ink" : "bg-sunken/70 group-hover:bg-sunken"}`}
                        >
                          <span
                            class={`rewind-bar-y w-full rounded-t-[4px] ${
                              isSelected ? "bg-accent" : isPeak ? "bg-ink group-hover:bg-ink/85" : "bg-ink/40 group-hover:bg-ink/75"
                            }`}
                            style={`height: ${pct}%`}
                          ></span>
                        </span>
                        <span class={`text-micro tabular-nums ${isSelected ? "font-semibold text-accent" : isPeak ? "font-semibold text-ink" : "text-muted"}`}>
                          {m.bags}<span class="sr-only"> {m.bags === 1 ? "bag" : "bags"}</span>
                        </span>
                      </button>
                    {:else}
                      <div class="flex min-w-0 flex-col items-center gap-1.5 font-ui">
                        <span class="text-micro text-muted" aria-hidden="true">&nbsp;</span>
                        <div class="flex h-36 w-full items-end rounded-t-[4px] bg-sunken/50"></div>
                        <span class="text-micro text-muted"><span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span></span>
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
                      <span class="text-label text-muted">
                        {plural(selectedMonthBucket.bags, "bag")} / {formatWeight(selectedMonthBucket.grams)}
                      </span>
                    </div>
                    <button
                      type="button"
                      class="btn btn-quiet btn-small"
                      onclick={closeMonth}
                    >
                      Close
                    </button>
                  </div>
                  <ul class="m-0 max-h-52 list-none divide-y divide-line overflow-y-auto p-0">
                    {#each selectedMonthBucket.items as item (item.id)}
                      <li class="flex items-baseline justify-between gap-3 py-2 text-ui">
                        <span class="min-w-0 truncate">
                          <a href={route(`/bags/${item.id}`)} class="font-medium text-ink no-underline hover:text-accent hover:underline">
                            {item.name}
                          </a>
                          {#if item.roaster && item.name !== item.roaster}
                            <span class="ml-1.5 text-label text-muted">{item.roaster}</span>
                          {/if}
                        </span>
                        <span class="shrink-0 text-label tabular-nums text-muted">{formatGrams(item.amount_g)}</span>
                      </li>
                    {/each}
                  </ul>
                </div>
              {/if}

              <dl class="m-0 mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5 font-ui sm:gap-4">
                <div>
                  <dt class="text-label text-muted">Average bag</dt>
                  <dd class="m-0 mt-0.5 text-body font-bold whitespace-nowrap text-ink sm:text-card">
                    {formatGrams(report.avgBagGrams)}
                  </dd>
                </div>
                <div>
                  <dt class="text-label text-muted">Active pace</dt>
                  <dd class="m-0 mt-0.5 text-body font-bold whitespace-nowrap text-ink sm:text-card">
                    {report.avgBagsPerActiveMonth.toLocaleString("en-US", { maximumFractionDigits: 1 })} / mo
                  </dd>
                </div>
                <div>
                  <dt class="text-label text-muted">Active months</dt>
                  <dd class="m-0 mt-0.5 text-body font-bold whitespace-nowrap text-ink sm:text-card">
                    {report.activeMonths} / 12
                  </dd>
                </div>
              </dl>
            </div>

          {:else if slide.id === "roasters"}
            <div>
              {#if showRoasterTrivia}
                <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                  Who showed up most in {report.year}?
                </h2>
                <p class="mt-2 mb-6 font-ui text-base text-muted">
                  You poured from {plural(report.uniqueRoasters, "roaster")} this year. Take a guess before the reveal.
                </p>

                <div class="grid gap-2.5 font-ui">
                  {#each report.roasterTrivia as option (option.id)}
                    <button
                      type="button"
                      class="btn btn-quiet w-full justify-between px-4 text-left"
                      onclick={() => pickTrivia(option.id)}
                    >
                      <span>{option.name}</span>
                      <span class="text-label font-normal text-muted">Pick</span>
                    </button>
                  {/each}
                </div>

                <div class="mt-3 font-ui">
                  <button
                    type="button"
                    class="inline-flex min-h-11 items-center border-0 bg-transparent px-1 text-ui text-accent underline underline-offset-4 hover:text-ink"
                    onclick={() => pickTrivia("skipped")}
                  >
                    Skip straight to the ranking
                  </button>
                </div>
              {:else}
                <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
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
                            <span class="w-4 shrink-0 text-label tabular-nums text-muted">{idx + 1}</span>
                            <span class={`truncate ${idx === 0 ? "text-panel font-semibold" : "text-base font-medium"}`}>
                              {r.name}
                            </span>
                          </span>
                          <span class="shrink-0 text-label text-muted">
                            {plural(r.bags, "bag")} / {formatWeight(r.grams)}
                          </span>
                        </div>
                        <div class="ml-6.5 h-2 overflow-hidden rounded bg-sunken">
                          <span
                            class={`rewind-bar-x block h-full rounded ${idx === 0 ? "bg-ink" : "bg-ink/40"}`}
                            style={`width: ${(r.bags / maxRoasterBags) * 100}%`}
                          ></span>
                        </div>
                      </div>
                    </li>
                  {/each}
                </ol>
                {#if report.oneOffRoasters > 0 && report.uniqueRoasters > 1}
                  <p class="m-0 mt-5 border-t border-line pt-4 font-ui text-ui text-muted">
                    {plural(report.oneOffRoasters, "roaster")} of {report.uniqueRoasters} {report.oneOffRoasters === 1 ? "was a" : "were"} single-bag {report.oneOffRoasters === 1 ? "visit" : "visits"}.
                  </p>
                {/if}
              {/if}
            </div>

          {:else if slide.id === "passport"}
            <div>
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                {#if report.uniqueOrigins > 0}
                  {plural(report.uniqueOrigins, "origin")} in your passport
                {:else}
                  Processes &amp; varieties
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
                    <div class="grid min-h-10 grid-cols-[minmax(6.5rem,9.5rem)_1fr] items-center gap-3 py-1.5 text-ui text-ink">
                      <span class={`truncate ${idx === 0 ? "font-semibold" : ""}`}>{origin.name}</span>
                      <span class="flex min-w-0 items-center gap-2.5">
                        <span class="block min-w-0 flex-1">
                          <span
                            class={`rewind-bar-x block h-2.5 min-w-[4px] rounded-r-[4px] ${idx === 0 ? "bg-ink" : "bg-ink/40"}`}
                            style={`width: ${(origin.bags / maxOriginBags) * 100}%`}
                          ></span>
                        </span>
                        <span class="text-label tabular-nums text-muted">{origin.bags}</span>
                      </span>
                    </div>
                  {/each}
                </div>
              {/if}

              <div class="mt-6 grid gap-5 border-t border-line pt-5 font-ui sm:grid-cols-2">
                {#if report.topProcesses.length > 0}
                  <div>
                    <h3 class="m-0 mb-2 text-ui font-semibold text-muted">Top processes, by bags</h3>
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
                    <h3 class="m-0 mb-2 text-ui font-semibold text-muted">Top varieties, by bags</h3>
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
              <div class="mb-6 border-b border-line pb-5">
                {#if report.persona.dominantFamily}
                  <span class={`chip tone-${FAMILY_TONE[report.persona.dominantFamily]} mb-2`}>
                    {FAMILY_LABEL[report.persona.dominantFamily]}
                  </span>
                {/if}
                <h2 tabindex="-1" class="m-0 rewind-heading text-ink outline-none">
                  {report.persona.title}
                </h2>
                <p class="m-0 mt-1.5 font-ui text-base text-muted">
                  {report.persona.summary}
                </p>
              </div>

              {#if orderedFlavorFamilies.length > 0}
                <div class="mb-2 flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1 font-ui text-label leading-5">
                  <span class="text-muted">Flavor spectrum</span>
                  {#if activeFamilyEntry}
                    <span
                      class={`tone-${FAMILY_TONE[activeFamilyEntry.family]} inline-flex min-w-0 items-center gap-1.5 font-medium text-tone-fg`}
                    >
                      <span class="inline-block size-2 shrink-0 rounded-full" style="background: var(--tone-bar)"></span>
                      <span class="min-w-0">{activeFamilyEntry.label}, {plural(activeFamilyEntry.bags, "bag")}</span>
                    </span>
                  {:else}
                    <span class="text-muted tabular-nums">{plural(report.uniqueTastingNotes, "tasting note")}</span>
                  {/if}
                  <LiveStatus message={flavorStatus} />
                </div>
                <div
                  role="group"
                  aria-label={flavorSpectrumAria}
                  class="rewind-bar-x mb-5 flex h-3.5 w-full gap-[2px] rounded bg-surface"
                  onpointerleave={() => (hoveredFamily = null)}
                >
                  {#each orderedFlavorFamilies as fam (fam.family)}
                    {const dim = $derived(activeFamily !== null && activeFamily !== fam.family)}
                    <button
                      type="button"
                      class={`tone-${FAMILY_TONE[fam.family]} relative h-full border-0 p-0 transition-opacity duration-150 ease-out motion-reduce:transition-none first:rounded-s last:rounded-e focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent`}
                      style={`width: ${(fam.bags / totalFamilyHits) * 100}%; background: var(--tone-bar); opacity: ${dim ? 0.35 : 1}`}
                      aria-label={`${fam.label}: ${plural(fam.bags, "bag")}`}
                      tabindex="-1"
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

                <p class="muted m-0 mt-3 mb-1 font-ui text-label">Bags with at least one note in each family</p>
                <div role="group" aria-label="Flavor families" class="grid grid-cols-[max-content_1fr] gap-x-3 font-ui" onpointerleave={() => (hoveredFamily = null)}>
                  {#each orderedFlavorFamilies as fam (fam.family)}
                    {const isActive = $derived(activeFamily === fam.family)}
                    {const dim = $derived(activeFamily !== null && !isActive)}
                    <button
                      type="button"
                      class={`tone-${FAMILY_TONE[fam.family]} col-span-2 grid min-h-10 cursor-pointer grid-cols-subgrid items-center rounded-md border-0 px-1.5 py-1.5 text-left font-ui text-ui text-ink transition-colors duration-150 motion-reduce:transition-none hover:bg-sunken pointer-coarse:min-h-11 ${isActive ? "bg-sunken" : "bg-transparent"}`}
                      aria-pressed={pinnedFamily === fam.family}
                      onpointerenter={(e) => {
                        if (e.pointerType === "mouse") hoveredFamily = fam.family;
                      }}
                      onfocus={() => (hoveredFamily = fam.family)}
                      onblur={() => (hoveredFamily = null)}
                      onclick={() => togglePinnedFamily(fam.family)}
                    >
                      <span class="chip justify-self-start">{fam.label}</span>
                      <span class="flex min-w-0 items-center gap-2.5">
                        <span class="block min-w-0 flex-1">
                          <span
                            class="rewind-bar-x block h-2.5 min-w-[4px] rounded-r-[4px] transition-opacity duration-150 motion-reduce:transition-none"
                            style={`width: ${(fam.bags / maxFamilyBags) * 100}%; background: var(--tone-bar); opacity: ${dim ? 0.35 : 1}`}
                          ></span>
                        </span>
                        <span class="min-w-[2ch] shrink-0 text-right text-label tabular-nums text-muted">{fam.bags}</span>
                      </span>
                    </button>
                  {/each}
                </div>
              {/if}

              {#if activeSeasonsCount >= 2}
                <div class="mt-6 border-t border-line pt-5 font-ui">
                  <h3 class="m-0 mb-3 text-ui font-semibold text-muted">Palate across the seasons</h3>
                  <dl class="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {#each report.seasons as s (s.season)}
                      <div>
                        <dt class="text-label text-muted">
                          {s.season}, {plural(s.bags, "bag")}
                        </dt>
                        <dd class="m-0 mt-1">
                          {#if s.dominantFamily && s.dominantLabel}
                            <span class={`chip tone-${FAMILY_TONE[s.dominantFamily]}`}>{s.dominantLabel}</span>
                          {:else}
                            <span class="text-label text-muted">—</span>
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
                    <h3 class="m-0 text-ui font-semibold text-muted">Most-tasted notes, by bags</h3>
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
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                How the bags moved
              </h2>
              <p class="mt-2 mb-6 font-ui text-base text-muted">
                {plural(report.states.empty, "bag")} finished so far; {plural(report.totalBags - report.states.empty, "bag")} still on hand from {report.year}.
              </p>

              <div
                role="img"
                aria-label={stateBarAria}
                class="rewind-bar-x mb-3 flex h-3 w-full overflow-hidden rounded bg-sunken"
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

              <dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-5 font-ui sm:grid-cols-6">
                <div class={vaultCell(0)}>
                  <dt class="text-label text-muted">Bags frozen</dt>
                  <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink">
                    {report.frozenBagsCount}
                  </dd>
                  {#if report.totalFreezeCycles > 0}
                    <dd class="m-0 mt-0.5 text-label text-muted">
                      {report.totalFreezeCycles === report.frozenBagsCount ? "" : `${plural(report.totalFreezeCycles, "cycle")}, `}{plural(report.totalDaysFrozen, "day")} frozen
                    </dd>
                  {/if}
                </div>

                <div class={vaultCell(1)}>
                  <dt class="text-label text-muted">Average rest (on hand)</dt>
                  <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink">
                    {report.avgDaysRested !== null ? plural(report.avgDaysRested, "day") : "—"}
                  </dd>
                  <dd class="m-0 mt-0.5 text-label text-muted">
                    {report.avgDaysRested !== null ? "Across current active bags" : "Not enough bags on hand"}
                  </dd>
                </div>

                {#if report.restAtOpen}
                  <div class={vaultCell(2)}>
                    <dt class="text-label text-muted">Typical rest at opening</dt>
                    <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink">
                      {plural(report.restAtOpen.median, "day")}
                    </dd>
                    <dd class="m-0 mt-0.5 text-label text-muted">
                      Median across {plural(report.restAtOpen.count, "bag")}
                    </dd>
                  </div>
                {/if}

                {#if report.daysToFinish}
                  <div class={vaultCell(report.restAtOpen ? 3 : 2)}>
                    <dt class="text-label text-muted">Typical days to finish</dt>
                    <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink">
                      {plural(report.daysToFinish.median, "day")}
                    </dd>
                    <dd class="m-0 mt-0.5 text-label text-muted">
                      Median across {plural(report.daysToFinish.count, "bag")}
                    </dd>
                  </div>
                {/if}

                <div class={vaultCell(vaultCount - 1)}>
                  <dt class="text-label text-muted">Caffeine</dt>
                  <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink">
                    {Math.round((report.caffeine.regular / report.totalBags) * 100)}% full caffeine
                  </dd>
                  <dd class="m-0 mt-0.5 text-label text-muted">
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
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                {formatWholeMoney(spend.total, currency)}{spend.pricedBags < report.totalBags
                  ? ` across ${plural(spend.pricedBags, "priced bag")}`
                  : ` on coffee in ${report.year}`}
              </h2>
              <p class="mt-2 mb-6 font-ui text-base text-muted">
                Across {plural(spend.orders, "order")}, at {formatMoney(spend.per100, { currency })} per 100g on average.
              </p>
              <dl class="rewind-ledger">
                {#each [["Best value", spend.best], ["Priciest per 100g", spend.priciest?.id === spend.best?.id ? null : spend.priciest]] as const as [label, bag] (label)}
                  {#if bag}
                    {@render ledgerRow({
                      label,
                      name: bag.name,
                      href: route(`/bags/${bag.id}`),
                      roaster: bag.roaster,
                      metric: `${formatMoney(bag.cost_per_100g_cents ?? 0, { currency })} / 100g`,
                      detail: bag.amount_g === 100 ? "" : `${formatMoney(bag.cost_cents, { whole: true, currency })} for ${formatGrams(bag.amount_g)}`,
                    })}
                  {/if}
                {/each}
                {#if topSpend}
                  {@render ledgerRow({
                    label: "Most spent with",
                    name: topSpend.name,
                    metric: formatMoney(topSpend.cents, { whole: true, currency }),
                    detail: avgRoasterSpend > 0 ? `${formatWholeMoney(topSpend.cents - avgRoasterSpend, currency)} above average` : "",
                  })}
                {/if}
              </dl>
            </div>

          {:else if slide.id === "superlatives"}
            <div>
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">
                Standout bags of {report.year}
              </h2>
              <p class="mt-2 mb-6 font-ui text-base text-muted">
                Records from this year, from the first roast to the longest freeze.
              </p>

              {#if yearMoments.length > 0}
                <div class="font-ui">
                  <h3 class="m-0 mb-3 text-ui font-semibold text-muted">Across the year</h3>
                  <div aria-hidden="true">
                    <div class="relative h-4">
                      <div class="absolute inset-x-0 top-1/2 h-px bg-line"></div>
                      {#each momentMarks as mark (mark.key)}
                        <span
                          class="absolute top-1/2 h-3 min-w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-surface"
                          style={`left: clamp(0.375rem, ${mark.at}%, calc(100% - 0.375rem)); width: calc(${mark.span}% + 0.75rem)`}
                        ></span>
                      {/each}
                    </div>
                    <div class="mt-1 grid grid-cols-12 text-micro text-muted">
                      {#each report.months as m (m.month)}
                        <span><span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span></span>
                      {/each}
                    </div>
                  </div>

                  <ol class="m-0 mt-5 grid list-none gap-x-6 gap-y-4 p-0 sm:grid-cols-3">
                    {#each yearMoments as moment (moment.label)}
                      <li class="min-w-0">
                        <div>
                          <div class="text-label text-muted">{moment.label}</div>
                          <div class="font-semibold text-ink">{formatDate(moment.date)}</div>
                          <div class="mt-1 text-ui">
                            {#if moment.href}
                              <a href={moment.href} class="text-ink no-underline hover:text-accent hover:underline">{moment.name}</a>
                            {:else}
                              <span class="text-ink">{moment.name}</span>
                            {/if}
                          </div>
                          {#if moment.roaster && moment.roaster !== moment.name}
                            <div class="text-label text-muted">{moment.roaster}</div>
                          {:else if moment.detail}
                            <div class="text-label text-muted">{moment.detail}</div>
                          {/if}
                        </div>
                      </li>
                    {/each}
                  </ol>
                </div>
              {/if}

              {#if recordRows.length > 0}
                <div class={`font-ui ${yearMoments.length > 0 ? "mt-7 border-t border-line pt-5" : ""}`}>
                  <h3 class="m-0 mb-4 text-ui font-semibold text-muted">Records</h3>
                  <dl class="m-0 grid grid-cols-2 gap-x-5 gap-y-6 sm:gap-x-8">
                    {#each recordRows as row (row.label)}
                      <div class="min-w-0">
                        <dt class="text-label text-muted">{row.label}</dt>
                        <dd class="m-0 mt-0.5 text-rewind-stat leading-tight font-bold text-ink">{row.item.metric}</dd>
                        <dd class="m-0 mt-1.5 text-ui">
                          <a href={route(`/bags/${row.item.id}`)} class="font-medium text-ink no-underline hover:text-accent hover:underline">{row.item.name}</a>{#if row.item.roaster && row.item.name !== row.item.roaster}<span class="text-muted">, {row.item.roaster}</span>{/if}
                        </dd>
                        {#if row.item.detail}
                          <dd class="m-0 mt-0.5 text-label text-muted">{row.item.detail}</dd>
                        {/if}
                      </div>
                    {/each}
                  </dl>
                </div>
              {/if}
            </div>

          {:else if slide.id === "keepsake"}
            <div class="font-ui">
              <h2 tabindex="-1" class="m-0 rewind-heading outline-none">Your {report.year} in coffee, itemized</h2>

              <div class="mt-7 grid gap-8 sm:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] sm:gap-9">
                <div class="w-full max-w-[22rem] justify-self-center sm:justify-self-stretch">
                  <div
                    class={`rewind-receipt-mat rounded-md p-3 sm:p-4 ${receipt.notes[0]?.family ? `tone-${FAMILY_TONE[receipt.notes[0].family]}` : ""}`}
                  >
                  <div class="rewind-receipt-frame">
                  <figure class="rewind-receipt rewind-receipt-type m-0 px-4 pt-7 pb-6 text-ui sm:px-5" aria-label={`Your ${report.year} receipt`}>
                    <div class="flex flex-col items-center text-center">
                      <img src={WORDMARK} width="105" height="22" alt="Off Roast" class="block h-5 w-auto" />
                      <div class="rewind-receipt-caps mt-3 text-card font-bold">House lot {report.year}</div>
                      <div class="text-label">{receipt.lead}</div>
                      {#if receipt.range}
                        <div class="rewind-receipt-muted text-label">{receipt.range}</div>
                      {/if}
                    </div>
                    <div class="rewind-receipt-rule"></div>
                    {#if receipt.lot.length > 0}
                      <dl class="m-0">
                        {#each receipt.lot as line (line.label)}
                          {@render receiptLine(line.label, line.value)}
                        {/each}
                      </dl>
                    {/if}
                    {#if receipt.lot.length > 0}
                      <div class="rewind-receipt-rule"></div>
                    {/if}
                    {#if receipt.notes.length > 0}
                      <table class="w-full border-collapse">
                        <thead>
                          <tr class="rewind-receipt-muted">
                            <th scope="col" class="p-0 pb-0.5 text-left font-normal">Top notes</th>
                            <th scope="col" class="p-0 pb-0.5 text-right font-normal">Bags</th>
                          </tr>
                        </thead>
                        <tbody>
                          {#each receipt.notes as note (note.id)}
                            <tr>
                              <td class="p-0 py-px">
                                <span class="flex min-w-0 items-center gap-2">
                                  <span
                                    class="size-2.5 shrink-0 rounded-[2px]"
                                    style={`background: ${note.family ? TONE_HEX[FAMILY_TONE[note.family]].bar : "#dedcd7"}`}
                                    aria-hidden="true"
                                  ></span>
                                  <span class="min-w-0 truncate" title={note.name}>{note.name}</span>
                                </span>
                              </td>
                              <td class="p-0 py-px pl-[2ch] text-right">{note.bags}</td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                      <div class="rewind-receipt-rule"></div>
                    {/if}
                    <table class="w-full border-collapse">
                      <thead>
                        <tr class="rewind-receipt-muted">
                          <th scope="col" class="w-px p-0 pb-0.5 text-left font-normal whitespace-nowrap">Qty</th>
                          <th scope="col" class="p-0 pb-0.5 pl-[3ch] text-left font-normal">Item</th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each receipt.items as item (item.label)}
                          <tr>
                            <td class="p-0 py-px text-right whitespace-nowrap">{item.qty}</td>
                            <td class="p-0 py-px pl-[3ch]">{item.label}</td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                    {#if receipt.totals.length > 0}
                      <div class="rewind-receipt-rule"></div>
                      <dl class="m-0">
                        {#each receipt.totals as line (line.label)}
                          {@render receiptLine(line.label, line.value)}
                        {/each}
                      </dl>
                    {/if}
                    <dl class="rewind-receipt-total m-0 mt-3 flex items-center justify-between gap-3 py-2.5">
                      <dt class="font-bold">Est. cups <span class="normal-case">(15g)</span></dt>
                      <dd class="relative m-0 text-card leading-tight font-bold">
                        <svg class="rewind-receipt-pen" viewBox="0 0 280 98" preserveAspectRatio="none" fill="none" aria-hidden="true">
                          <path d="M194 10C137 -3 8 11 7 54C6 100 271 108 273 44C275 5 147 -1 72 19" stroke="#bd4223" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke" />
                        </svg>
                        {receipt.cups}
                      </dd>
                    </dl>
                    {#if receipt.barcode}
                      <div class="mt-5 flex h-11 justify-center gap-px" role="img" aria-label={receipt.barcode.label}>
                        {#each receipt.barcode.groups as group, g (group.key)}
                          {#if g > 0}<span class="rewind-barcode-gap"></span>{/if}
                          {#each group.bars as bar (bar.key)}
                            <span class="rewind-barcode-bar" style={`flex: 0 1 ${bar.weight * 4}px`}></span>
                          {/each}
                        {/each}
                      </div>
                    {/if}
                    <p class="rewind-receipt-caps m-0 mt-3 text-center font-bold">Thank you</p>
                  </figure>
                  </div>
                  </div>
                </div>

                <div class="flex min-w-0 flex-col gap-7">
                  {#if pace}
                    <dl class="m-0 grid border-t border-line">
                      {#each pace as stat (stat.label)}
                        <div class="grid min-h-[4.75rem] grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 gap-y-0.5 border-b border-line py-3">
                          <dt class="col-start-1 row-start-1 text-label text-muted">{stat.label}</dt>
                          <dd class="col-start-2 row-span-2 row-start-1 m-0 self-center text-rewind-figure leading-none font-bold whitespace-nowrap text-ink">{stat.value}</dd>
                          <dd class="col-start-1 row-start-2 m-0 text-micro text-muted">{stat.note}</dd>
                        </div>
                      {/each}
                    </dl>
                  {/if}

                  <div>
                    {#if report.year < report.currentYear}
                      <div class="text-card font-bold text-ink">That was {report.year}</div>
                      <p class="m-0 mt-1 text-ui text-muted">Save the receipt or share it. Your {report.year} ledger is archived here whenever you want to look back.</p>
                    {:else}
                      <div class="text-card font-bold text-ink">See you in {report.year + 1}</div>
                      <p class="m-0 mt-1 text-ui text-muted">Save the receipt or share it. Your next one starts with the first bag you log in January.</p>
                    {/if}
                  </div>

                  <div class="sm:mt-auto">
                      <div class="grid gap-2.5">
                        {#if canShare}
                          <button bind:this={shareReceiptBtn} type="button" class="btn" aria-disabled={sharing || undefined} aria-busy={sharing} onclick={sharePng}>
                            {sharing ? "Preparing image…" : "Share receipt"}
                          </button>
                          <button bind:this={saveReceiptBtn} type="button" class="btn btn-quiet whitespace-nowrap px-3" aria-disabled={downloading || undefined} aria-busy={downloading} onclick={downloadPng}>
                            {downloading ? "Saving…" : "Save receipt"}
                          </button>
                        {:else}
                          <button bind:this={saveReceiptBtn} type="button" class="btn whitespace-nowrap px-3" aria-disabled={downloading || undefined} aria-busy={downloading} onclick={downloadPng}>
                            {downloading ? "Saving…" : "Save receipt"}
                          </button>
                        {/if}
                        <button bind:this={copySummaryBtn} type="button" class="btn btn-quiet whitespace-nowrap px-3" onclick={copySummary}>
                          Copy summary
                        </button>
                      </div>

                      <p role="status" aria-live="polite" class="note mt-2 min-h-[1.35rem] text-ui text-muted">
                        {statusMessage}
                      </p>
                      <LiveStatus
                        message={actionError}
                        politeness="alert"
                        visibility="visible"
                        class="note note-error mt-1 block text-ui empty:hidden"
                      />
                      {#if showCopyFallback}
                        <div class="mt-2.5 grid gap-2">
                          <textarea
                            readonly
                            rows="5"
                            aria-label="Rewind summary text"
                            class="field h-auto py-2 text-label"
                            value={formatRewindText(report, spend?.total ?? null, currency)}
                            onclick={(e) => e.currentTarget.select()}
                          ></textarea>
                          <button type="button" class="btn btn-quiet btn-small justify-self-start" onclick={dismissCopyFallback}>
                            Dismiss
                          </button>
                        </div>
                      {/if}
                    <a href={route("/")} class="mt-1 inline-flex min-h-11 items-center text-ui">Back to queue</a>
                  </div>
                </div>
              </div>
            </div>
          {/if}
        </article>
      {/each}
    </section>


  </div>
{/if}

<style>
  .rewind-cover {
    border-color: var(--color-ink);
    background: var(--color-ink);
    color: var(--color-bg);
  }
  .rewind-cover-heading {
    color: inherit;
  }
  .rewind-cover-muted {
    color: color-mix(in oklab, var(--color-bg) 70%, transparent);
  }
  .rewind-cover-stats {
    border-color: color-mix(in oklab, var(--color-bg) 20%, transparent);
  }
  .rewind-cover::selection,
  .rewind-cover :global(*)::selection {
    background: color-mix(in srgb, var(--color-accent) 70%, var(--color-ink));
    color: var(--color-bg);
  }
  .rewind-receipt-mat {
    background: color-mix(in oklab, var(--tone-bar, var(--color-line)) 24%, var(--color-sunken));
  }
  @media (prefers-color-scheme: dark) {
    .rewind-cover {
      border-color: var(--color-line);
      background: var(--color-sunken);
      color: var(--color-ink);
    }
    .rewind-cover-muted {
      color: var(--color-muted);
    }
    .rewind-cover-stats {
      border-color: var(--color-line);
    }
    .rewind-cover::selection,
    .rewind-cover :global(*)::selection {
      background: color-mix(in srgb, var(--color-accent) 32%, var(--color-sunken));
      color: var(--color-ink);
    }
    .rewind-receipt-mat {
      background: var(--color-sunken);
      box-shadow: inset 0 0 0 1px var(--color-line);
    }
  }
  .rewind-receipt-frame {
    filter: drop-shadow(0 0 0.5px rgb(20 18 15 / 0.45)) drop-shadow(0 1px 3px rgb(20 18 15 / 0.08));
    align-self: start;
  }
  .rewind-receipt {
    background: #fffdf8;
    color: #14120f;
    mask:
      conic-gradient(from 135deg at top, #14120f 90deg, transparent 0) top / 14px 7px repeat-x,
      linear-gradient(#14120f 0 0) center / 100% calc(100% - 14px) no-repeat,
      conic-gradient(from -45deg at bottom, #14120f 90deg, transparent 0) bottom / 14px 7px repeat-x;
  }
  .rewind-receipt ::selection {
    background: #14120f;
    color: #fffdf8;
  }
  .rewind-receipt-muted {
    color: #56514a;
  }
  .rewind-receipt-type {
    font-family: ui-monospace, Menlo, Consolas, "Liberation Mono", monospace;
    line-height: 1.5;
  }
  .rewind-receipt-type dt,
  .rewind-receipt-type th,
  .rewind-receipt-caps {
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .rewind-receipt-type dt,
  .rewind-receipt-type th {
    font-size: var(--text-label);
  }
  .rewind-receipt-total {
    border-top: 3px double #14120f;
    border-bottom: 3px double #14120f;
  }
  .rewind-receipt-rule {
    margin: 0.75rem 0;
    border-top: 1.5px dashed #14120f;
  }
  .rewind-receipt-pen {
    position: absolute;
    inset: -0.55rem -0.8rem -0.45rem -1.3rem;
    width: calc(100% + 2.1rem);
    height: calc(100% + 1rem);
    overflow: visible;
  }
  .rewind-barcode-bar {
    min-width: 0.5px;
    background: #14120f;
  }
  .rewind-barcode-gap {
    flex: 0 1 4px;
  }
  .rewind-ledger {
    margin: 0;
    border-top: 1px solid var(--color-line);
    font-family: var(--font-ui);
  }
  .rewind-ledger-row {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    column-gap: 1rem;
    row-gap: 0.15rem;
    align-items: baseline;
    padding-block: 0.8rem;
    border-bottom: 1px solid var(--color-line);
  }
  .rewind-ledger-row:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .rewind-ledger-label {
    grid-column: 1 / -1;
    font-size: var(--text-label);
    color: var(--color-muted);
  }
  @media (min-width: 40rem) {
    .rewind-ledger-row {
      grid-template-columns: 9rem minmax(0, 1fr) minmax(auto, 15rem);
      column-gap: 1.25rem;
    }
    .rewind-ledger-label {
      grid-column: auto;
    }
  }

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
