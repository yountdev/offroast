<script lang="ts">
  import DonutChart, { type Slice } from "./DonutChart.svelte";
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
  <div class="mb-3 flex items-start justify-between gap-3">
    <div>
      <h2 class="m-0 text-[1.05rem] font-semibold">{title}</h2>
      {#if note}<p class="muted m-0 mt-0.5 text-[0.82rem]">{note}</p>{/if}
    </div>
    {#if shown.length > 0}<ViewToggle {title} />{/if}
  </div>
  {#if shown.length === 0}<p class="muted m-0 text-[0.9rem]">{empty}</p>{:else}
    <div data-view-pane="donut" class="flex flex-1 flex-col"><DonutChart {title} {slices} {unit} /></div>
    <div data-view-pane="bars" class="-mx-1.5 grid content-center">
      {#each shown as s (s.key)}<svelte:element
          this={s.href ? "a" : "div"}
          href={s.href}
          class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken pointer-coarse:min-h-11"
        >
          <span class="break-words">{s.label}</span>
          <span class="text-[0.82rem] tabular-nums text-muted">{s.count}</span>
          <span class="col-span-2 h-1.5 min-w-[4px] rounded-r-[3px]" style={`width: ${(s.count / max) * 100}%; background: ${s.color}`}></span>
        </svelte:element>{/each}
    </div>
  {/if}
</section>
