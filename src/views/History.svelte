<script lang="ts">
  import { route } from "../lib/client";
  import Icon from "../components/Icon.svelte";
  import BagList from "../components/bags/BagList.svelte";
  import RestLegend from "../components/bags/RestLegend.svelte";
  import SearchField from "../components/SearchField.svelte";
  import { compareByRoastDate, type Bag } from "../lib/db/bags";
  import { composedBagTitle } from "../shared/bag-title";
  import { CAFFEINE_LABEL, FAMILY_LABEL, formatWeight, plural, STATE_LABEL } from "../lib/ui";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS } from "../shared/rest-window";
  import { BAG_STATES, CAFFEINE_LEVELS, FAMILIES } from "../shared/enums";
  import { sameText } from "../shared/text-values";
  import type { loadHistory } from "./History";
  export let data: Awaited<ReturnType<typeof loadHistory>>;
  const { all, options, settings, inNotes } = data;
  export let search: string;
  const params = new URLSearchParams(search);
  const num = (key: string) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const q = (params.get("q") ?? "").trim();
  const qLower = q.toLocaleLowerCase();
  const state = BAG_STATES.find((s) => s === params.get("state")) ?? null;
  const caffeine = CAFFEINE_LEVELS.find((c) => c === params.get("caffeine")) ?? null;
  const level = settings.show_roast_level ? (ROAST_LEVELS.find((l) => l === params.get("level")) ?? null) : null;
  const family = FAMILIES.find((f) => f === params.get("family")) ?? null;
  const roaster = num("roaster");
  const origin = num("origin");
  const text = (key: string) => (params.get(key) ?? "").trim() || null;
  const region = text("region");
  const producer = text("producer");
  const tagFilters = [
    { key: "processing", label: "Process", kind: "processing", pick: (b: Bag) => b.processing },
    { key: "varietal", label: "Variety", kind: "varietal", pick: (b: Bag) => b.varietals },
    { key: "note", label: "Tasting note", kind: "tasting_note", pick: (b: Bag) => b.tasting_notes },
  ] as const;
  const tagIds = Object.fromEntries(tagFilters.map((f) => [f.key, num(f.key)]));

  const matchesQuery = (b: Bag) =>
    !qLower ||
    b.name.toLocaleLowerCase().includes(qLower) ||
    composedBagTitle(b).toLocaleLowerCase().includes(qLower) ||
    (b.roaster?.name.toLocaleLowerCase().includes(qLower) ?? false) ||
    (b.origin?.name.toLocaleLowerCase().includes(qLower) ?? false) ||
    [b.region, b.producer, b.farm].some((v) => v?.toLocaleLowerCase().includes(qLower)) ||
    b.processing.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
    b.varietals.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
    b.tasting_notes.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
    inNotes.has(b.id);

  const bags = all
    .filter(
      (b) =>
        matchesQuery(b) &&
        (!state || b.state === state) &&
        (!caffeine || b.caffeine === caffeine) &&
        (!level || b.roast_level === level) &&
        (!family || b.tasting_notes.some((t) => t.family === family)) &&
        (!roaster || b.roaster?.id === roaster) &&
        (!origin || b.origin?.id === origin) &&
        (!region || sameText(b.region, region)) &&
        (!producer || sameText(b.producer, producer)) &&
        tagFilters.every((f) => !tagIds[f.key] || f.pick(b).some((t) => t.id === tagIds[f.key])),
    )
    .sort((a, b) => compareByRoastDate(a, b, settings.coffee_name_enabled));
  const secondaryCount = [caffeine, level, region, producer, ...Object.values(tagIds)].filter(Boolean).length;
  const textChoices = (values: { name: string }[], current: string | null) => {
    const names = [...new Map(values.map((v) => [v.name.toLocaleLowerCase(), v.name])).values()];
    if (current && !names.some((n) => sameText(n, current))) names.push(current);
    return names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  };
  const filtered = Boolean(q || state || family || roaster || origin || secondaryCount > 0);
  const grams = bags.reduce((sum, b) => sum + b.amount_g, 0);
  const gramsOnHand = bags.filter((b) => b.state !== "empty").reduce((sum, b) => sum + b.amount_g, 0);
  const used = <T extends { bags: number }>(list: T[]) => list.filter((o) => o.bags > 0);
  const sel = (on: boolean) => `field field-small max-w-[11.5rem] max-sm:w-full max-sm:max-w-none ${on ? "border-ink bg-sunken font-semibold text-ink" : "text-muted"}`;
</script>

<div class="page-head">
  <h1 class="page-title">History</h1>
  <div class="flex flex-wrap items-center gap-3">
    <span class="muted">{filtered ? `${bags.length} of ${all.length} bags` : plural(all.length, "bag")}</span>
    <RestLegend class="max-sm:order-last max-sm:w-full" />
  </div>
</div>

<form class="mb-4 grid gap-2.5" method="get" data-autosubmit aria-label="Filter bags">
  <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
    <SearchField class="max-sm:col-span-2 max-sm:max-w-none" name="q" value={q} aria-label="Search bags" placeholder="Search bags, roasters, notes…" />
    <select class={sel(Boolean(state))} name="state" aria-label="State">
      <option value="">State</option>
      {#each BAG_STATES as s}<option value={s} selected={s === state}>{STATE_LABEL[s]}</option>{/each}
    </select>
    <select class={sel(Boolean(roaster))} name="roaster" aria-label="Roaster">
      <option value="">Roaster</option>
      {#each used(options.roasters) as o}<option value={o.id} selected={o.id === roaster}>{o.name}</option>{/each}
    </select>
    <select class={sel(Boolean(origin))} name="origin" aria-label="Origin">
      <option value="">Origin</option>
      {#each used(options.origins) as o}<option value={o.id} selected={o.id === origin}>{o.name}</option>{/each}
    </select>
    <select class={sel(Boolean(family))} name="family" aria-label="Flavor family">
      <option value="">Flavor family</option>
      {#each FAMILIES as f}<option value={f} selected={f === family}>{FAMILY_LABEL[f]}</option>{/each}
    </select>
    {#if filtered}<a class="btn btn-small btn-quiet max-sm:col-span-2" href={route("/all")}>Clear</a>{/if}
  </div>

  <details class="group" open={secondaryCount > 0}>
    <summary class="muted inline-flex cursor-pointer items-center gap-1 font-ui text-label hover:text-ink pointer-coarse:min-h-11">
      <span class="inline-flex group-open:rotate-180"><Icon name="caret-down" size={14} /></span>
      <span>{secondaryCount > 0 ? `More filters (${secondaryCount})` : "More filters"}</span>
    </summary>
    <div class="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      <select class={sel(Boolean(caffeine))} name="caffeine" aria-label="Caffeine">
        <option value="">Caffeine</option>
        {#each CAFFEINE_LEVELS as c}<option value={c} selected={c === caffeine}>{CAFFEINE_LABEL[c]}</option>{/each}
      </select>
      {#if settings.show_roast_level}<select class={sel(Boolean(level))} name="level" aria-label="Roast level">
          <option value="">Roast level</option>
          {#each ROAST_LEVELS as l}<option value={l} selected={l === level}>{ROAST_LEVEL_LABEL[l]}</option>{/each}
        </select>{/if}
      <select class={sel(Boolean(region))} name="region" aria-label="Region">
        <option value="">Region</option>
        {#each textChoices(options.regions, region) as r}<option value={r} selected={sameText(region, r)}>{r}</option>{/each}
      </select>
      <select class={sel(Boolean(producer))} name="producer" aria-label="Producer">
        <option value="">Producer</option>
        {#each textChoices(options.producers, producer) as p}<option value={p} selected={sameText(producer, p)}>{p}</option>{/each}
      </select>
      {#each tagFilters as f}<select class={sel(Boolean(tagIds[f.key]))} name={f.key} aria-label={f.label}>
          <option value="">{f.label}</option>
          {#each used(options.tags.filter((t) => t.kind === f.kind)) as t}<option value={t.id} selected={t.id === tagIds[f.key]}>
              {t.name}
            </option>{/each}
        </select>{/each}
    </div>
  </details>
  <noscript><button class="btn btn-small" type="submit">Filter</button></noscript>
</form>

<div>
{#if bags.length}
  <BagList {bags} menu showAmount roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} coffeeName={settings.coffee_name_enabled} />{:else}<p class="muted my-4">
    {#if all.length}No bags match these filters.{:else}Every bag you add shows up here, including empty ones. <a href={route("/add")}>Add a bag</a>.{/if}
  </p>{/if}

<footer class="muted mt-4 text-right">
  {plural(bags.length, "bag")} / {formatWeight(grams)} total / {formatWeight(gramsOnHand)} on hand
</footer>
</div>
