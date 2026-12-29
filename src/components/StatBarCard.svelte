<script lang="ts">
  import { plural } from "../lib/ui";
  import type { NamedCount, RegionCount, TextCount } from "../lib/db/stats";
  import DonutChart, { type Slice } from "./DonutChart.svelte";
  import Icon from "./Icon.svelte";
  import ViewToggle from "./ViewToggle.svelte";

  type StatBarItem = (NamedCount | TextCount | RegionCount) & { href?: string };

  interface Props {
    title: string;
    unit: [one: string, many?: string];
    items: StatBarItem[];
    limit?: number;
    class?: string;
    /** Adds a donut of the top five plus Other, toggled against the bars and remembered under this id. */
    donut?: string;
    /** Bags behind the chart, when one bag can count under several items. */
    bagTotal?: number;
    note?: string;
  }

  let { title, unit, items, limit = 8, class: className = "", donut, bagTotal, note }: Props = $props();
  const max = $derived(Math.max(1, ...items.map((i) => i.bags)));
  const shown = $derived(items.slice(0, limit));
  const hidden = $derived(items.slice(limit));
  const label = (item: StatBarItem) => ("label" in item ? item.label : item.name);
  const TOP = 5;
  const tone = (i: number) =>
    i < TOP
      ? `color-mix(in oklab, var(--color-accent) ${[100, 82, 66, 52, 40][i]}%, var(--color-rank-fade))`
      : "color-mix(in srgb, var(--color-muted) 30%, var(--color-surface))";
  const slices = $derived.by(() => {
    const top = items.slice(0, items.length > TOP + 1 ? TOP : TOP + 1);
    const rest = items.slice(top.length);
    const list: Slice[] = top.map((item, i) => ({
      key: label(item),
      label: label(item),
      count: item.bags,
      color: tone(i),
      href: item.href,
    }));
    if (rest.length > 0) {
      const count = rest.reduce((n, item) => n + item.bags, 0);
      list.push({
        key: "other",
        label: `${rest.length} other ${rest.length === 1 ? unit[0] : (unit[1] ?? `${unit[0]}s`)}`,
        count,
        color: tone(TOP),
        showsBars: true,
      });
    }
    return list;
  });
</script>

{#snippet row(item: StatBarItem)}
  {#if item.href}<a
      href={item.href}
      class="group grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-ui text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11 pointer-coarse:content-center"
    >
      <span class="wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-focus-visible:underline">{label(item)}</span>
      <span class="inline-flex items-center gap-1 text-label tabular-nums text-muted">
        <span>{item.bags}</span>
        <span
          aria-hidden="true"
          class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
          ><Icon name="caret-right" size={12} /></span
        >
      </span>
      <span
        class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]"
        style={`width: ${(item.bags / max) * 100}%; background: color-mix(in srgb, var(--color-muted) 65%, var(--color-line))`}
      ></span>
    </a>{:else}<div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] px-1.5 py-[0.3rem] text-ui text-ink">
      <span class="wrap-break-word">{label(item)}</span>
      <span class="text-label tabular-nums text-muted">{item.bags}</span>
      <span
        class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]"
        style={`width: ${(item.bags / max) * 100}%; background: color-mix(in srgb, var(--color-muted) 65%, var(--color-line))`}
      ></span>
    </div>{/if}
{/snippet}

<section
  data-chart-view={donut && items.length > 0 ? donut : undefined}
  data-view={donut && items.length > 0 ? "donut" : undefined}
  class={`${className} @container flex flex-col rounded-md border border-line bg-surface px-5 py-4 font-ui`}
>
  <div class={`flex flex-wrap justify-between gap-x-3 gap-y-1 ${donut && items.length > 0 ? "mb-3 items-center" : "mb-2 items-baseline"}`}>
    <h3 class="panel-heading">{title}</h3>
    <div class="flex items-center gap-3">
      <span class="muted text-label">{plural(items.length, ...unit)}</span>
      {#if donut && items.length > 0}<ViewToggle {title} />{/if}
    </div>
  </div>
  {#if donut && items.length > 0}<div data-view-pane="donut"><DonutChart {title} {slices} unit={["bag", "bags"]} centerTotal={bagTotal} /></div>{/if}
  {#if items.length === 0}<p class="muted m-0 text-ui">No data yet.</p>{:else}<div data-view-pane="bars" class="-mx-1.5 grid">
      <div class="flex justify-end px-1.5 pb-0.5 text-label text-muted">Bags</div>
      {#each shown as item}{@render row(item)}{/each}
      {#if hidden.length > 0}<details class="group mt-1">
          <summary
            class="muted inline-flex cursor-pointer items-center px-1.5 py-1 text-label tabular-nums hover:text-ink pointer-coarse:min-h-11"
          >
            <span class="group-open:hidden">{`Show ${hidden.length} more`}</span>
            <span class="hidden group-open:inline">{`Hide ${hidden.length} more`}</span>
          </summary>
          <div class="mt-1 grid">
            {#each hidden as item}{@render row(item)}{/each}
          </div>
        </details>{/if}
    </div>{/if}
  {#if note && items.length > 0}<p class="muted m-0 mt-auto pt-2 text-label">{note}</p>{/if}
</section>
