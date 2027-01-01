<script lang="ts">
  import { actions, NETWORK_ERROR } from "../lib/client";
  import { withRecentSignIn } from "../lib/confirm-identity.svelte";
  import type { ExportSummary } from "../lib/db/export";
  import Icon from "./Icon.svelte";
  import DateInput from "./DateInput.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import RestoreBackup from "./RestoreBackup.svelte";
  import { firstFocusable, focusAfterTick, restoreFocus } from "../lib/focus";
  import { addDays } from "../shared/dates";
  import { BAG_STATES } from "../shared/enums";
  import { plural, STATE_LABEL, STATE_TONE } from "../lib/ui";

  type BagState = (typeof BAG_STATES)[number];
  type Section = "bags" | "places" | "tags" | "settings" | "prices";

  let { today }: { today: string } = $props();

  const presets = [
    { key: "any", label: "Any time" },
    { key: "90", label: "Last 90 days" },
    { key: "year", label: "This year" },
    { key: "custom", label: "Custom" },
  ] as const;

  let open = $state(false);
  let summaryData = $state<ExportSummary | null>(null);
  let loading = $state(false);
  let loadError = $state("");
  let toggleBtn = $state<HTMLButtonElement>();
  let builderEl = $state<HTMLDivElement>();
  let retryBtn = $state<HTMLButtonElement>();
  let sections = $state<Section[]>(["bags", "places", "tags", "settings", "prices"]);
  let states = $state<BagState[]>([...BAG_STATES]);
  let preset = $state<(typeof presets)[number]["key"]>("any");
  let customFrom = $state("");
  let customTo = $state("");

  async function loadSummary(fromRetry = false) {
    if (summaryData || loading) return;
    loading = true;
    loadError = "";
    if (fromRetry) {
      void restoreFocus(
        () => (loading && open ? builderEl : null),
        () => (loading ? toggleBtn : null),
      );
    }
    try {
      const result = await actions.account.exportSummary();
      if (result.error) {
        loadError = result.error.message || "Couldn't load export counts.";
      } else if (result.data) {
        summaryData = result.data;
        if (!summaryData.counts.orders) sections = sections.filter((section) => section !== "prices");
      } else {
        loadError = "Couldn't load export counts.";
      }
    } catch {
      loadError = "Couldn't load export counts.";
    } finally {
      loading = false;
    }
    if (fromRetry && open && document.activeElement === builderEl) {
      if (summaryData) {
        await focusAfterTick(() => firstFocusable(builderEl) ?? builderEl ?? toggleBtn);
      } else if (loadError) {
        await restoreFocus(() => retryBtn, () => toggleBtn);
      }
    }
  }

  function toggleBuilder() {
    open = !open;
    if (open && !summaryData && !loading) void loadSummary();
  }

  const range = $derived.by(() => {
    if (preset === "90") return { from: addDays(today, -90), to: "" };
    if (preset === "year") return { from: `${today.slice(0, 4)}-01-01`, to: "" };
    if (preset === "custom") return { from: customFrom, to: customTo };
    return { from: "", to: "" };
  });
  const rangeError = $derived(range.from && range.to && range.from > range.to ? "The start date is after the end date." : "");

  const bagStats = $derived.by(() => {
    const buckets = summaryData?.bags ?? [];
    const hasRange = Boolean(range.from || range.to);
    const selectedStates = new Set(states);
    const byState: Record<BagState, number> = { sealed: 0, frozen: 0, open: 0, empty: 0 };
    let total = 0;
    let matching = 0;
    let undated = 0;

    for (const bucket of buckets) {
      const n = bucket.count;
      total += n;
      if (!hasRange || (bucket.roast_date && (!range.from || bucket.roast_date >= range.from) && (!range.to || bucket.roast_date <= range.to))) {
        byState[bucket.state] += n;
        if (selectedStates.has(bucket.state)) matching += n;
      } else if (!bucket.roast_date && selectedStates.has(bucket.state)) {
        undated += n;
      }
    }

    return { total, byState, matching, undated };
  });

  const sectionDefs = $derived.by((): { key: Section; label: string; detail: string }[] => {
    const counts = summaryData?.counts ?? { roasters: 0, origins: 0, tags: 0, orders: 0 };
    return [
      { key: "bags", label: "Bags", detail: `${plural(bagStats.total, "bag")}, with tags and freezes` },
      { key: "places", label: "Roasters and origins", detail: `${plural(counts.roasters, "roaster")}, ${plural(counts.origins, "origin")}` },
      { key: "tags", label: "Tag list", detail: plural(counts.tags, "tag") },
      { key: "settings", label: "Settings", detail: "Display and rest windows" },
      ...(counts.orders > 0
        ? [{ key: "prices" as const, label: "Orders and subscriptions", detail: `${plural(counts.orders, "order")}, with sellers and subscriptions` }]
        : []),
    ];
  });

  const withBags = $derived(sections.includes("bags"));
  const blocked = $derived(!summaryData || !sections.length || (withBags && (!states.length || !!rangeError)));

  const href = $derived.by(() => {
    const p = new URLSearchParams({ scoped: "1" });
    for (const s of sections) p.append("include", s);
    if (withBags) {
      for (const s of states) p.append("state", s);
      if (range.from) p.set("from", range.from);
      if (range.to) p.set("to", range.to);
    }
    return `/api/export?${p}`;
  });

  const summary = $derived.by(() => {
    const parts = sectionDefs
      .filter((d) => sections.includes(d.key))
      .map((d) => (d.key === "bags" ? plural(bagStats.matching, "bag") : d.label.toLowerCase()));
    if (!parts.length) return "Nothing selected";
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  });

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  let error = $state("");
  let downloading = $state(false);
  let restoreStatus = $state("");
  let restoreAlert = $state("");
  const statusMessage = $derived(
    (open && loading ? "Loading export options…" : "") || (downloading ? "Preparing export…" : "") || restoreStatus,
  );
  const alertMessage = $derived((open ? loadError || rangeError : "") || error || restoreAlert);

  function parseFilename(disposition: string | null): string {
    const match = disposition?.match(/filename="([^"]+)"/i) ?? disposition?.match(/filename=([^;\s]+)/i);
    return match?.[1] || `offroast-${today}.json`;
  }

  function triggerBlobDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function fetchExport(
    targetHref: string,
  ): Promise<{ data?: { blob: Blob; filename: string }; error?: { code: string; message: string } }> {
    let res: Response;
    try {
      res = await fetch(targetHref, { credentials: "same-origin" });
    } catch {
      return { error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } };
    }

    if (res.ok) {
      const blob = await res.blob();
      const filename = parseFilename(res.headers.get("Content-Disposition"));
      return { data: { blob, filename } };
    }

    const message = (await res.text().catch(() => "")).trim();
    if (res.status === 403) {
      return { error: { code: "FORBIDDEN", message: message || "Sign in again to export your data." } };
    }
    if (res.status === 400) {
      return {
        error: {
          code: "BAD_REQUEST",
          message: message || "Export options weren't valid. Check your selection and try again.",
        },
      };
    }
    return {
      error: {
        code: "SERVER_ERROR",
        message: "Couldn't export your data right now. Try again in a moment.",
      },
    };
  }

  async function download(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    event.preventDefault();
    if (downloading) return;
    const { href: targetHref } = event.currentTarget;
    error = "";
    downloading = true;
    try {
      const check = await withRecentSignIn(() => actions.account.checkRecent());
      if (!check) return;
      if (check.error) {
        error = check.error.message;
        return;
      }

      const result = await withRecentSignIn(() => fetchExport(targetHref));
      if (!result) return;
      if (result.error) {
        error = result.error.message;
        return;
      }
      if (result.data) {
        triggerBlobDownload(result.data.blob, result.data.filename);
      }
    } finally {
      downloading = false;
    }
  }

  const tile =
    "flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent";
</script>

<div class="settings-panel">
  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Data backup</span>
      <span class="settings-row-hint">Every bag, freeze, tag, order and setting as one JSON file. Bag photos are not included.</span>
    </div>
    <div class="settings-row-control">
      <a class="btn btn-quiet" href="/api/export" download onclick={download} aria-busy={downloading || undefined}><Icon name="download-simple" /> Export everything</a>
    </div>
  </div>

  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Pick what to export</span>
      <span class="settings-row-hint">Narrow it down by section, bag state or roast date. Bag photos are not included.</span>
    </div>
    <div class="settings-row-control">
      <button bind:this={toggleBtn} class="btn btn-quiet" type="button" aria-expanded={open} aria-controls={open ? "export-builder" : undefined} onclick={toggleBuilder}>
        {open ? "Close" : "Choose"}
        <Icon name={open ? "caret-up" : "caret-down"} size={14} />
      </button>
    </div>
  </div>

  {#if open}
    <div id="export-builder" bind:this={builderEl} tabindex="-1" class="grid gap-6 border-t border-line bg-sunken/50 px-4 py-5 sm:px-5">
      {#if !summaryData}
        {#if loadError}
          <div class="flex flex-wrap items-center justify-between gap-3">
            <p class="note note-error m-0">{loadError}</p>
            <button bind:this={retryBtn} class="btn btn-small btn-quiet" type="button" onclick={() => void loadSummary(true)}>Try again</button>
          </div>
        {:else}
          <p class="m-0 text-ui text-muted">Loading export options…</p>
        {/if}

        <div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-3 border-t border-line pt-4">
          <button class="btn" type="button" disabled><Icon name="download-simple" /> Export</button>
        </div>
      {:else}
        <fieldset class="m-0 border-0 p-0">
          <legend class="mb-2 p-0 text-label text-muted">Include</legend>
          <div class="grid gap-2 sm:grid-cols-2">
            {#each sectionDefs as d (d.key)}
              {const on = $derived(sections.includes(d.key))}
              <label class={`${tile} ${on ? "border-ink bg-surface text-ink" : "border-field bg-surface/60 text-muted hover:border-muted hover:text-ink"}`}>
                <input type="checkbox" class="sr-only" checked={on} onchange={() => (sections = toggle(sections, d.key))} />
                <span
                  class={`grid size-5 shrink-0 place-items-center rounded border transition-colors duration-150 motion-reduce:transition-none ${on ? "border-accent bg-accent text-surface" : "border-muted/60"}`}
                  aria-hidden="true"
                >
                  {#if on}<Icon name="check" size={13} />{/if}
                </span>
                <span class="grid min-w-0">
                  <span class="text-ui">{d.label}</span>
                  <span class="truncate text-label text-muted tabular-nums">{d.detail}</span>
                </span>
              </label>
            {/each}
          </div>
        </fieldset>

        {#if withBags}
          <fieldset class="m-0 border-0 p-0">
            <legend class="mb-2 p-0 text-label text-muted">Roasted</legend>
            <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Roast date range">
              {#each presets as p (p.key)}
                <label
                  class={`inline-flex min-h-9 cursor-pointer items-center rounded-md border px-3 text-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent pointer-coarse:min-h-11 ${preset === p.key ? "border-ink bg-surface font-semibold text-ink" : "border-field text-muted hover:border-muted hover:text-ink"}`}
                >
                  <input type="radio" name="export-range" value={p.key} class="sr-only" bind:group={preset} />
                  {p.label}
                </label>
              {/each}
            </div>
            {#if preset === "custom"}
              <div class="mt-3 grid max-w-md grid-cols-2 gap-3 *:min-w-0">
                <label class="stack">From <DateInput class="field field-small w-full" bind:value={customFrom} max={customTo || undefined} /></label>
                <label class="stack">To <DateInput class="field field-small w-full" bind:value={customTo} min={customFrom || undefined} /></label>
              </div>
            {/if}
            {#if rangeError}
              <p class="note note-error mt-2">{rangeError}</p>
            {:else if bagStats.undated}
              <p class="mt-2 mb-0 text-label text-muted">{plural(bagStats.undated, "bag")} without a roast date left out.</p>
            {/if}
          </fieldset>

          <fieldset class="m-0 border-0 p-0">
            <legend class="mb-2 p-0 text-label text-muted">Bag state</legend>
            <div class="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {#each BAG_STATES as s (s)}
                {const on = $derived(states.includes(s))}
                <label
                  class={`tone-${STATE_TONE[s]} flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border px-3 text-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${on ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-field text-muted hover:border-muted hover:text-ink"}`}
                >
                  <input type="checkbox" class="sr-only" checked={on} onchange={() => (states = toggle(states, s))} />
                  {STATE_LABEL[s]}
                  <span class="tabular-nums opacity-80">{bagStats.byState[s]}</span>
                </label>
              {/each}
            </div>
          </fieldset>
        {/if}

        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line pt-4">
          <p class="m-0 min-w-0 flex-[1_1_14rem] text-ui text-muted" aria-live="polite">
            {#if blocked}
              {!sections.length ? "Pick at least one section." : !states.length ? "Pick at least one bag state." : "Fix the dates to export."}
            {:else}
              <span class="text-ink">{summary}</span>{withBags && bagStats.matching === 0 ? ". No bags match." : ""}
            {/if}
          </p>
          {#if blocked}
            <button class="btn" type="button" disabled><Icon name="download-simple" /> Export</button>
          {:else}
            <a class="btn" {href} download onclick={download}><Icon name="download-simple" /> Export</a>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <RestoreBackup
    onRestored={() => {
      summaryData = null;
      loadError = "";
      if (open) void loadSummary();
    }}
    onStatus={(msg) => {
      restoreStatus = msg;
    }}
    onAlert={(msg) => {
      restoreAlert = msg;
    }}
  />
</div>
{#if error}<p class="note note-error mt-3">{error}</p>{/if}
<LiveStatus message={statusMessage} politeness="status" />
<LiveStatus message={alertMessage} politeness="alert" />
