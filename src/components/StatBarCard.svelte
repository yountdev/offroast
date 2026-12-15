<script lang="ts">
  import { route } from "../lib/client";
  import { plural } from "../lib/ui";
  import type { NamedCount, RegionCount, TextCount } from "../lib/db/stats";
  import DonutChart from "./DonutChart.svelte";
  import ViewToggle from "./ViewToggle.svelte";

  interface Props {
    title: string;
    unit: [one: string, many?: string];
    items: (NamedCount | TextCount | RegionCount)[];
    filterKey: "origin" | "processing" | "varietal" | "region" | "producer";
    limit?: number;
    class?: string;
    /** Adds a donut of the top five plus Other, toggled against the bars and remembered under this id. */
    donut?: string;
  }

  let { title, unit, items, filterKey, limit = 8, class: className = "", donut }: Props = $props();
  const max = $derived(Math.max(1, ...items.map((i) => i.bags)));
  const shown = $derived(items.slice(0, limit));
  const hidden = $derived(items.slice(limit));
  const href = (item: NamedCount | TextCount | RegionCount) => {
    const params = new URLSearchParams({ [filterKey]: "id" in item ? String(item.id) : item.name });
    if ("origin_id" in item && item.origin_id) params.set("origin", String(item.origin_id));
    return `/all?${params}`;
  };
  const label = (item: NamedCount | TextCount | RegionCount) => ("label" in item ? item.label : item.name);
  const TOP = 5;
  const tone = (i: number) =>
    i < TOP
      ? `color-mix(in oklab, var(--color-accent) ${[100, 82, 66, 52, 40][i]}%, var(--color-rank-fade))`
      : "color-mix(in srgb, var(--color-muted) 30%, var(--color-surface))";
  const slices = $derived.by(() => {
    const top = items.slice(0, items.length > TOP + 1 ? TOP : TOP + 1);
    const rest = items.slice(top.length);
    const list = top.map((item, i) => ({ key: label(item), label: label(item), count: item.bags, color: tone(i), href: route(href(item)) }));
    if (rest.length > 0) {
      const count = rest.reduce((n, item) => n + item.bags, 0);
      list.push({ key: "other", label: `${rest.length} other ${rest.length === 1 ? unit[0] : (unit[1] ?? `${unit[0]}s`)}`, count, color: tone(TOP), href: "", showsBars: true } as (typeof list)[number]);
    }
    return list;
  });
</script>

{#snippet row(item: NamedCount | TextCount | RegionCount)}
  <a
    href={route(href(item))}
    class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken"
  >
    <span class="break-words">{label(item)}</span>
    <span class="text-[0.82rem] tabular-nums text-muted">{item.bags}</span>
    <span
      class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]"
      style={`width: ${(item.bags / max) * 100}%; background: color-mix(in srgb, var(--color-muted) 65%, var(--color-line))`}
    ></span>
  </a>
{/snippet}

<section
  data-chart-view={donut && items.length > 0 ? donut : undefined}
  data-view={donut && items.length > 0 ? "donut" : undefined}
  class={`${className} @container rounded-md border border-line bg-surface px-5 py-4 font-ui`}
>
  <div class={`flex flex-wrap justify-between gap-x-3 gap-y-1 ${donut && items.length > 0 ? "mb-3 items-center" : "mb-2 items-baseline"}`}>
    <h3 class="m-0 text-[1.05rem] font-semibold">{title}</h3>
    <div class="flex items-center gap-3">
      <span class="muted text-[0.82rem]">{plural(items.length, ...unit)}</span>
      {#if donut && items.length > 0}<ViewToggle {title} />{/if}
    </div>
  </div>
  {#if donut && items.length > 0}<div data-view-pane="donut"><DonutChart {title} {slices} unit={["bag", "bags"]} /></div>{/if}
  {#if items.length === 0}<p class="muted m-0 text-[0.9rem]">No data yet.</p>{:else}<div data-view-pane="bars" class="-mx-1.5 grid">
      {#each shown as item}{@render row(item)}{/each}
      {#if hidden.length > 0}<details class="group mt-1">
          <summary
            class="muted inline-flex cursor-pointer items-center px-1.5 py-1 text-[0.83rem] tabular-nums hover:text-ink pointer-coarse:min-h-11"
          >
            <span class="group-open:hidden">{`Show ${hidden.length} more`}</span>
            <span class="hidden group-open:inline">{`Hide ${hidden.length} more`}</span>
          </summary>
          <div class="mt-1 grid">
            {#each hidden as item}{@render row(item)}{/each}
          </div>
        </details>{/if}
    </div>{/if}
</section>
