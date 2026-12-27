<script lang="ts">
  import { actions } from "astro:actions";
  import { withRecentSignIn } from "../lib/confirm-identity";
  import Icon from "./Icon.svelte";
  import DateInput from "./DateInput.svelte";
  import { addDays } from "../shared/dates";
  import { BAG_STATES } from "../shared/enums";
  import { plural, STATE_LABEL, STATE_TONE } from "../lib/ui";

  type BagState = (typeof BAG_STATES)[number];
  type Section = "bags" | "places" | "tags" | "settings" | "prices";

  let {
    bags,
    roasters,
    origins,
    tags,
    orders = 0,
    today,
  }: {
    bags: { state: BagState; roast_date: string | null }[];
    roasters: number;
    origins: number;
    tags: number;
    orders?: number;
    today: string;
  } = $props();

  const sectionDefs: { key: Section; label: string; detail: () => string }[] = [
    { key: "bags", label: "Bags", detail: () => `${plural(bags.length, "bag")}, with tags and freezes` },
    { key: "places", label: "Roasters and origins", detail: () => `${plural(roasters, "roaster")}, ${plural(origins, "origin")}` },
    { key: "tags", label: "Tag list", detail: () => plural(tags, "tag") },
    { key: "settings", label: "Settings", detail: () => "Display and rest windows" },
    ...(orders > 0
      ? [{ key: "prices" as const, label: "Orders and subscriptions", detail: () => `${plural(orders, "order")}, with sellers and subscriptions` }]
      : []),
  ];

  const presets = [
    { key: "any", label: "Any time" },
    { key: "90", label: "Last 90 days" },
    { key: "year", label: "This year" },
    { key: "custom", label: "Custom" },
  ] as const;

  let open = $state(false);
  let sections = $state<Section[]>(["bags", "places", "tags", "settings", "prices"]);
  let states = $state<BagState[]>([...BAG_STATES]);
  let preset = $state<(typeof presets)[number]["key"]>("any");
  let customFrom = $state("");
  let customTo = $state("");

  const range = $derived.by(() => {
    if (preset === "90") return { from: addDays(today, -90), to: "" };
    if (preset === "year") return { from: `${today.slice(0, 4)}-01-01`, to: "" };
    if (preset === "custom") return { from: customFrom, to: customTo };
    return { from: "", to: "" };
  });
  const rangeError = $derived(range.from && range.to && range.from > range.to ? "The start date is after the end date." : "");

  const inRange = (d: string | null) => (!range.from && !range.to) || (!!d && (!range.from || d >= range.from) && (!range.to || d <= range.to));
  const datedBags = $derived(bags.filter((b) => inRange(b.roast_date)));
  const stateCount = (s: BagState) => datedBags.filter((b) => b.state === s).length;
  const matching = $derived(datedBags.filter((b) => states.includes(b.state)).length);
  const undated = $derived(range.from || range.to ? bags.filter((b) => !b.roast_date && states.includes(b.state)).length : 0);

  const withBags = $derived(sections.includes("bags"));
  const blocked = $derived(!sections.length || (withBags && (!states.length || !!rangeError)));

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
      .map((d) => (d.key === "bags" ? plural(matching, "bag") : d.label.toLowerCase()));
    if (!parts.length) return "Nothing selected";
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  });

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  let error = $state("");

  async function download(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    event.preventDefault();
    const { href } = event.currentTarget;
    error = "";
    const result = await withRecentSignIn(() => actions.account.checkRecent());
    if (result?.error) error = result.error.message;
    else if (result) location.assign(href);
  }

  const tile =
    "flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent";
</script>

<div class="settings-panel">
  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Full backup</span>
      <span class="settings-row-hint">Every bag, freeze, tag and setting as one JSON file.</span>
    </div>
    <div class="settings-row-control">
      <a class="btn btn-quiet" href="/api/export" download onclick={download}><Icon name="download-simple" /> Export everything</a>
    </div>
  </div>

  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Pick what to export</span>
      <span class="settings-row-hint">Narrow it down by section, bag state or roast date. Not a full backup.</span>
    </div>
    <div class="settings-row-control">
      <button class="btn btn-quiet" type="button" aria-expanded={open} aria-controls="export-builder" onclick={() => (open = !open)}>
        {open ? "Close" : "Choose"}
        <Icon name={open ? "caret-up" : "caret-down"} size={14} />
      </button>
    </div>
  </div>

  {#if open}
    <div id="export-builder" class="grid gap-6 border-t border-line bg-sunken/50 px-4 py-5 sm:px-5">
      <fieldset class="m-0 border-0 p-0">
        <legend class="mb-2 p-0 text-label text-muted">Include</legend>
        <div class="grid gap-2 sm:grid-cols-2">
          {#each sectionDefs as d (d.key)}
            {@const on = sections.includes(d.key)}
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
                <span class="truncate text-label text-muted tabular-nums">{d.detail()}</span>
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
            <p class="note note-error mt-2" role="alert">{rangeError}</p>
          {:else if undated}
            <p class="mt-2 mb-0 text-label text-muted">{plural(undated, "bag")} without a roast date left out.</p>
          {/if}
        </fieldset>

        <fieldset class="m-0 border-0 p-0">
          <legend class="mb-2 p-0 text-label text-muted">Bag state</legend>
          <div class="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {#each BAG_STATES as s (s)}
              {@const on = states.includes(s)}
              <label
                class={`tone-${STATE_TONE[s]} flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border px-3 text-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${on ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-field text-muted hover:border-muted hover:text-ink"}`}
              >
                <input type="checkbox" class="sr-only" checked={on} onchange={() => (states = toggle(states, s))} />
                {STATE_LABEL[s]}
                <span class="tabular-nums opacity-80">{stateCount(s)}</span>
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
            <span class="text-ink">{summary}</span>{withBags && matching === 0 ? ". No bags match." : ""}
          {/if}
        </p>
        {#if blocked}
          <button class="btn" type="button" disabled><Icon name="download-simple" /> Export</button>
        {:else}
          <a class="btn" {href} download onclick={download}><Icon name="download-simple" /> Export</a>
        {/if}
      </div>
    </div>
  {/if}
</div>
{#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
