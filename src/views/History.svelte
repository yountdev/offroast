<script lang="ts">
  import { route } from "../lib/client";
  import Icon from "../components/Icon.svelte";
  import BagList from "../components/bags/BagList.svelte";
  import RestLegend from "../components/bags/RestLegend.svelte";
  import SearchField from "../components/SearchField.svelte";
  import { CAFFEINE_LABEL, FAMILY_LABEL, formatWeight, plural, STATE_LABEL } from "../lib/ui";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS } from "../shared/rest-window";
  import { BAG_STATES, CAFFEINE_LEVELS, FAMILIES, readFamily } from "../shared/enums";
  import { compareBaseText, sameText } from "../shared/text-values";
  import type { loadHistory } from "./History";
  let { data, search }: { data: Awaited<ReturnType<typeof loadHistory>>; search: string } = $props();
  const { bags, totalCount, filteredCount, totalGrams, gramsOnHand, page, totalPages, options, settings } = $derived(data);
  const params = $derived(new URLSearchParams(search));
  const num = (key: string) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const q = $derived((params.get("q") ?? "").trim());
  const state = $derived(BAG_STATES.find((s) => s === params.get("state")) ?? null);
  const caffeine = $derived(CAFFEINE_LEVELS.find((c) => c === params.get("caffeine")) ?? null);
  const level = $derived(settings.show_roast_level ? (ROAST_LEVELS.find((l) => l === params.get("level")) ?? null) : null);
  const family = $derived(readFamily(params.get("family")));
  const roaster = $derived(num("roaster"));
  const origin = $derived(num("origin"));
  const text = (key: string) => (params.get(key) ?? "").trim() || null;
  const region = $derived(text("region"));
  const producer = $derived(text("producer"));
  const tagFilters = [
    { key: "processing", label: "Process", kind: "processing" },
    { key: "varietal", label: "Variety", kind: "varietal" },
    { key: "note", label: "Tasting note", kind: "tasting_note" },
  ] as const;
  const tagIds = $derived(Object.fromEntries(tagFilters.map((f) => [f.key, num(f.key)])));

  const primaryCount = $derived([state, family, roaster, origin].filter(Boolean).length);
  const secondaryCount = $derived([caffeine, level, region, producer, ...Object.values(tagIds)].filter(Boolean).length);
  const activeFilterCount = $derived(primaryCount + secondaryCount);
  const textChoices = (values: { name: string }[], current: string | null) => {
    const names = [...new Map(values.map((v) => [v.name.toLocaleLowerCase(), v.name])).values()];
    if (current && !names.some((n) => sameText(n, current))) names.push(current);
    return names.sort(compareBaseText);
  };
  const filtered = $derived(Boolean(q || activeFilterCount > 0));
  const countText = $derived(filtered ? `${filteredCount} of ${totalCount} bags` : plural(totalCount, "bag"));
  const statusSummary = $derived(filteredCount === 0 && totalCount > 0 ? "No bags match these filters." : countText);
  const clearFiltersHref = $derived(q ? route(`/all?q=${encodeURIComponent(q)}`) : route("/all"));
  const removeFilterHref = (key: string) => {
    const next = new URLSearchParams(params);
    next.delete(key);
    next.delete("page");
    const qs = next.toString();
    return route("/all" + (qs ? "?" + qs : ""));
  };
  const activeFilters = $derived.by(() => {
    const chips: { key: string; label: string; value: string }[] = [];
    if (state) chips.push({ key: "state", label: "State", value: STATE_LABEL[state] });
    if (roaster) {
      chips.push({
        key: "roaster",
        label: "Roaster",
        value: options.roasters.find((o) => o.id === roaster)?.name ?? String(roaster),
      });
    }
    if (origin) {
      chips.push({
        key: "origin",
        label: "Origin",
        value: options.origins.find((o) => o.id === origin)?.name ?? String(origin),
      });
    }
    if (family) chips.push({ key: "family", label: "Flavor family", value: FAMILY_LABEL[family] });
    if (caffeine) chips.push({ key: "caffeine", label: "Caffeine", value: CAFFEINE_LABEL[caffeine] });
    if (level) chips.push({ key: "level", label: "Roast level", value: ROAST_LEVEL_LABEL[level] });
    if (region) {
      chips.push({
        key: "region",
        label: "Region",
        value: textChoices(options.regions, region).find((r) => sameText(region, r)) ?? region,
      });
    }
    if (producer) {
      chips.push({
        key: "producer",
        label: "Producer",
        value: textChoices(options.producers, producer).find((p) => sameText(producer, p)) ?? producer,
      });
    }
    for (const f of tagFilters) {
      const id = tagIds[f.key];
      if (id) {
        const name = options.tags.find((t) => t.kind === f.kind && t.id === id)?.name ?? String(id);
        chips.push({ key: f.key, label: f.label, value: name });
      }
    }
    return chips;
  });
  const sel = (on: boolean) =>
    `field field-small max-w-[11.5rem] max-sm:min-h-11 max-sm:w-full max-sm:max-w-none ${on ? "border-ink bg-sunken font-semibold text-ink" : "text-muted"}`;
  const pageHref = (targetPage: number) => {
    const next = new URLSearchParams(params);
    if (targetPage <= 1) next.delete("page");
    else next.set("page", String(targetPage));
    const qs = next.toString();
    return route("/all" + (qs ? "?" + qs : ""));
  };
</script>

<div class="page-head">
  <h1 class="page-title">History</h1>
  <span class="muted tabular-nums" data-history-count>{countText}</span>
</div>

<form class="mb-4 grid gap-2.5" method="get" data-autosubmit aria-label="Filter bags">
  <div class="flex items-center gap-2 sm:flex-wrap">
    <SearchField class="max-sm:min-w-0 max-sm:flex-1 max-sm:max-w-none" name="q" value={q} aria-label="Search bags" placeholder="Search bags, roasters, notes…" />
    <button
      type="button"
      popovertarget="history-filters"
      data-filter-toggle
      aria-label={activeFilterCount > 0 ? `Filters (${activeFilterCount} active)` : "Filters"}
      class={`btn btn-small btn-quiet shrink-0 gap-1.5 sm:hidden pointer-coarse:min-w-11 ${activeFilterCount > 0 ? "border-ink bg-sunken font-semibold text-ink" : "border-field bg-surface px-2.5 font-normal text-muted hover:border-muted hover:text-ink"}`}
    >
      <Icon name="funnel" size={16} />
      {#if activeFilterCount > 0}<span class="tabular-nums">{activeFilterCount}</span>{/if}
    </button>

    <div id="history-filters" popover role="group" class="history-filters" data-filter-sheet aria-label="Filters">
      <div class="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 pb-2 sm:hidden">
        <span class="font-ui text-panel font-semibold text-ink">Filters</span>
        <button
          type="button"
          popovertarget="history-filters"
          popovertargetaction="hide"
          aria-label="Close filters"
          class="-mr-1.5 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Icon name="x" size={18} />
        </button>
      </div>

      <div class="grid flex-1 content-start gap-2.5 overflow-y-auto overscroll-contain px-4 pb-3 sm:contents">
        <div class="grid grid-cols-2 gap-2 sm:contents">
          <select class={sel(Boolean(state))} name="state" aria-label="State" value={state ?? ""}>
            <option value="">State</option>
            {#each BAG_STATES as s}<option value={s} selected={s === state}>{STATE_LABEL[s]}</option>{/each}
          </select>
          <select class={sel(Boolean(roaster))} name="roaster" aria-label="Roaster" value={roaster ? String(roaster) : ""}>
            <option value="">Roaster</option>
            {#each options.roasters as o}<option value={o.id} selected={o.id === roaster}>{o.name}</option>{/each}
          </select>
          <select class={sel(Boolean(origin))} name="origin" aria-label="Origin" value={origin ? String(origin) : ""}>
            <option value="">Origin</option>
            {#each options.origins as o}<option value={o.id} selected={o.id === origin}>{o.name}</option>{/each}
          </select>
          <select class={sel(Boolean(family))} name="family" aria-label="Flavor family" value={family ?? ""}>
            <option value="">Flavor family</option>
            {#each FAMILIES as f}<option value={f} selected={f === family}>{FAMILY_LABEL[f]}</option>{/each}
          </select>
          <span class="contents" data-clear-all-slot>
            {#if filtered}<a class="btn btn-small btn-quiet max-sm:hidden" href={route("/all")}>Clear</a>{/if}
          </span>
        </div>

        <div class="sm:mt-0.5 sm:basis-full">
          <button
            type="button"
            data-more-filters
            aria-expanded={secondaryCount > 0 ? "true" : "false"}
            aria-controls="history-more-filters"
            class="muted inline-flex cursor-pointer items-center gap-1 font-ui text-label hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:min-h-11 pointer-coarse:min-h-11"
          >
            <span class="inline-flex transition-transform duration-150 motion-reduce:transition-none [[aria-expanded=true]_&]:rotate-180">
              <Icon name="caret-down" size={14} />
            </span>
            <span data-more-filters-label>{secondaryCount > 0 ? `More filters (${secondaryCount})` : "More filters"}</span>
          </button>
          <div
            id="history-more-filters"
            data-more-panel
            hidden={secondaryCount === 0}
            class="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center [&[hidden]]:hidden"
          >
            <select class={sel(Boolean(caffeine))} name="caffeine" aria-label="Caffeine" value={caffeine ?? ""}>
              <option value="">Caffeine</option>
              {#each CAFFEINE_LEVELS as c}<option value={c} selected={c === caffeine}>{CAFFEINE_LABEL[c]}</option>{/each}
            </select>
            {#if settings.show_roast_level}<select class={sel(Boolean(level))} name="level" aria-label="Roast level" value={level ?? ""}>
                <option value="">Roast level</option>
                {#each ROAST_LEVELS as l}<option value={l} selected={l === level}>{ROAST_LEVEL_LABEL[l]}</option>{/each}
              </select>{/if}
            <select
              class={sel(Boolean(region))}
              name="region"
              aria-label="Region"
              value={region ? (textChoices(options.regions, region).find((r) => sameText(region, r)) ?? region) : ""}
            >
              <option value="">Region</option>
              {#each textChoices(options.regions, region) as r}<option value={r} selected={sameText(region, r)}>{r}</option>{/each}
            </select>
            <select
              class={sel(Boolean(producer))}
              name="producer"
              aria-label="Producer"
              value={producer ? (textChoices(options.producers, producer).find((p) => sameText(producer, p)) ?? producer) : ""}
            >
              <option value="">Producer</option>
              {#each textChoices(options.producers, producer) as p}<option value={p} selected={sameText(producer, p)}>{p}</option>{/each}
            </select>
            {#each tagFilters as f}<select class={sel(Boolean(tagIds[f.key]))} name={f.key} aria-label={f.label} value={tagIds[f.key] ? String(tagIds[f.key]) : ""}>
                <option value="">{f.label}</option>
                {#each options.tags.filter((t) => t.kind === f.kind) as t}<option value={t.id} selected={t.id === tagIds[f.key]}>
                    {t.name}
                  </option>{/each}
              </select>{/each}
          </div>
        </div>
      </div>

      <div
        data-filter-footer
        class="flex shrink-0 items-center gap-2.5 border-t border-line bg-surface px-4 pt-3 pb-[calc(0.85rem+env(safe-area-inset-bottom))] sm:hidden"
      >
        <a
          class={`btn btn-quiet shrink-0 ${activeFilterCount > 0 ? "" : "hidden"}`}
          data-clear-filters
          href={clearFiltersHref}
        >Clear</a>
        <button type="submit" class="btn flex-1" data-apply-filters>Apply filters</button>
      </div>
    </div>
  </div>
  <div data-active-filters class={activeFilters.length > 0 ? "flex flex-wrap items-center gap-2 sm:hidden" : "hidden"}>
    {#if activeFilters.length > 0}
      {#each activeFilters as chip (chip.key)}
        <a
          href={removeFilterHref(chip.key)}
          data-remove-filter={chip.key}
          aria-label={`Remove ${chip.label}: ${chip.value} filter`}
          class="inline-flex max-w-full items-center gap-1.5 rounded border border-line bg-surface px-2.5 py-1 font-ui text-label text-ink no-underline transition-colors duration-100 hover:border-muted hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-11"
        >
          <span class="truncate">{chip.label}: {chip.value}</span>
          <span class="inline-flex shrink-0 text-muted"><Icon name="x" size={12} /></span>
        </a>
      {/each}
      <a
        href={clearFiltersHref}
        data-clear-active-filters
        class="inline-flex items-center rounded px-1.5 font-ui text-label text-muted no-underline transition-colors duration-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent hit-inline"
      >
        Clear
      </a>
    {/if}
  </div>
  <noscript><button class="btn btn-small max-sm:hidden" type="submit">Filter</button></noscript>
</form>

<span role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-history-status></span>

<div data-history-results data-history-summary={statusSummary}>
<RestLegend class="mb-3" />
{#if bags.length}
  <BagList {bags} menu showAmount roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} coffeeName={settings.coffee_name_enabled} />{:else}<p class="muted my-4">
    {#if totalCount}No bags match these filters.{:else}Every bag you add shows up here, including empty ones. <a href={route("/add")}>Add a bag</a>.{/if}
  </p>{/if}

{#if totalPages > 1}
  <nav class="mt-4 flex items-center justify-between gap-2" aria-label="Pagination">
    {#if page > 1}
      <a class="btn btn-small btn-quiet" href={pageHref(page - 1)} rel="prev">Previous</a>
    {:else}
      <button type="button" class="btn btn-small btn-quiet disabled:hover:bg-transparent" disabled>Previous</button>
    {/if}
    <span class="muted font-ui text-label tabular-nums">Page {page} of {totalPages}</span>
    {#if page < totalPages}
      <a class="btn btn-small btn-quiet" href={pageHref(page + 1)} rel="next">Next</a>
    {:else}
      <button type="button" class="btn btn-small btn-quiet disabled:hover:bg-transparent" disabled>Next</button>
    {/if}
  </nav>
{/if}

<footer class="muted mt-4 text-right">
  {plural(filteredCount, "bag")} / {formatWeight(totalGrams)} total / {formatWeight(gramsOnHand)} on hand
</footer>
</div>
