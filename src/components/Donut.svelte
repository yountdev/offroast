<script lang="ts">
  import DonutChart, { type Slice } from "./DonutChart.svelte";
  import Icon from "./Icon.svelte";
  import ViewToggle from "./ViewToggle.svelte";

  interface Props {
    id: string;
    title: string;
    slices: Slice[];
    note?: string;
    empty?: string;
    unit?: [string, string];
  }

  let { id, title, slices, note = "", empty = "No data yet.", unit = ["bag", "bags"] }: Props = $props();
  const shown = $derived(slices.filter((s) => s.count > 0));
  const max = $derived(Math.max(1, ...shown.map((s) => s.count)));
</script>

<section data-chart-view={id} data-view="donut" class="@container flex flex-col rounded-md border border-line bg-surface px-5 py-4 font-ui">
  <div class="mb-3 flex items-center justify-between gap-3">
    <h2 class="panel-heading">{title}</h2>
    {#if shown.length > 0}<ViewToggle {title} />{/if}
  </div>
  {#if shown.length === 0}<p class="muted m-0 text-ui">{empty}</p>{:else}
    <div aria-hidden="true" class="flex-1"></div>
    <div data-view-pane="donut"><DonutChart {title} {slices} {unit} /></div>
    <div data-view-pane="bars" class="-mx-1.5 grid content-center">
      {#each shown as s (s.key)}{#if s.href}<a
          href={s.href}
          class="group grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-ui text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11 pointer-coarse:content-center"
        >
          <span class="wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-focus-visible:underline">{s.label}</span>
          <span class="inline-flex items-center gap-1 text-label tabular-nums text-muted">
            <span>{s.count}</span>
            <span
              aria-hidden="true"
              class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
              ><Icon name="caret-right" size={12} /></span
            >
          </span>
          <span class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]" style={`width: ${(s.count / max) * 100}%; background: ${s.color}`}></span>
        </a>{:else}<div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] px-1.5 py-[0.3rem] text-ui text-ink">
          <span class="wrap-break-word">{s.label}</span>
          <span class="text-label tabular-nums text-muted">{s.count}</span>
          <span class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]" style={`width: ${(s.count / max) * 100}%; background: ${s.color}`}></span>
        </div>{/if}{/each}
    </div>
  {/if}
  {#if note || shown.length > 0}<div class="flex flex-1 flex-col justify-end">
      {#if note}<p class="muted m-0 pt-2 text-label">{note}</p>{/if}
    </div>{/if}
</section>
