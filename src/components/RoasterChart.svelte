<script lang="ts">
  import { route } from "../lib/client";
  import type { RoasterBar } from "../lib/db/stats";
  import { STATE_LABEL, plural } from "../lib/ui";
  import Icon from "./Icon.svelte";

  interface Props {
    bars: RoasterBar[];
    threshold?: number;
  }

  let { bars, threshold = 0 }: Props = $props();
  const order = ["sealed", "open", "frozen", "empty"] as const;
  const max = $derived(Math.max(1, ...bars.map((b) => b.total)));
  const shown = $derived(bars.filter((b) => b.total > threshold));
  const hidden = $derived(bars.filter((b) => b.total <= threshold));
  const hiddenBags = $derived(hidden.reduce((sum, b) => sum + b.total, 0));
  const tip = (bar: RoasterBar) =>
    `${bar.name}: ${plural(bar.total, "bag")} (${order
      .filter((s) => bar.counts[s])
      .map((s) => `${bar.counts[s]} ${STATE_LABEL[s].toLowerCase()}`)
      .join(", ")})`;
  const rowClass =
    "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-left text-ui text-ink transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent data-on:bg-sunken hover:bg-sunken pointer-coarse:min-h-11 pointer-coarse:content-center @xl:grid-cols-[clamp(7rem,22%,11rem)_minmax(0,1fr)_3rem] @xl:items-center @xl:py-[0.3rem]";
</script>

{#snippet rowBody(bar: RoasterBar)}
  <span
    class={bar.id !== null
      ? "wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-data-on:underline group-focus-visible:underline"
      : "wrap-break-word"}>{bar.name}</span
  >
  <span class="inline-flex items-center justify-end gap-1 text-right tabular-nums text-muted @xl:col-start-3 @xl:row-start-1">
    <span>{bar.total}</span>
    {#if bar.id !== null}<span
        aria-hidden="true"
        class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-data-on:opacity-100 group-focus-visible:opacity-100"
        ><Icon name="caret-right" size={12} /></span
      >{:else}<span aria-hidden="true" class="inline-block w-3"></span>{/if}
  </span>
  <span class="col-span-2 flex h-2.5 gap-[2px] @xl:col-span-1 @xl:col-start-2 @xl:row-start-1 @xl:h-[0.9rem]" style={`width: ${(bar.total / max) * 100}%`}>
    {#each order.filter((s) => bar.counts[s]) as s}
      <span class="min-w-[3px] last:rounded-r-[4px]" style={`flex: ${bar.counts[s]}; background: var(--color-mark-${s})`}></span>{/each}
  </span>
{/snippet}

{#snippet row(bar: RoasterBar)}
  {#if bar.id !== null}<a
      href={route(`/all?roaster=${bar.id}`)}
      data-row
      class={`${rowClass} group no-underline`}
      data-tip={tip(bar)}
      aria-label={tip(bar)}
    >
      {@render rowBody(bar)}
    </a>{:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Focus and taps reveal the same breakdown as hover.) -->
    <div tabindex="0" role="img" data-row class={rowClass} data-tip={tip(bar)} aria-label={tip(bar)}>
      {@render rowBody(bar)}
    </div>
  {/if}
{/snippet}

<figure data-chart class="@container m-0 rounded-md border border-line bg-surface px-5 py-4 font-ui">
  <figcaption class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
    <span class="text-panel font-semibold">Bags per roaster by state</span>
    <span class="flex flex-wrap gap-x-[0.9rem] gap-y-[0.4rem] text-label text-muted">
      {#each order as s}<span class="inline-flex items-center gap-[0.35rem]">
          <i class="size-[0.7rem] rounded-[3px]" style={`background: var(--color-mark-${s})`}></i>
          {STATE_LABEL[s]}
        </span>{/each}
    </span>
  </figcaption>
  <p data-tip-out class="mt-0 mb-1 min-h-[1.3rem] text-label text-muted" role="status" aria-live="polite" aria-atomic="true"></p>
  {#if bars.length === 0}<p class="muted m-0 text-ui">No bags yet.</p>{/if}
  <div data-rows class="-mx-1.5 grid">
    {#each shown as bar}{@render row(bar)}{/each}
    {#if hidden.length > 0}<details class="group mt-1">
        <summary
          class="muted inline-flex cursor-pointer items-center px-1.5 py-1 text-label tabular-nums hover:text-ink pointer-coarse:min-h-11"
        >
          <span class="group-open:hidden">{`Show ${plural(hidden.length, "more roaster")} (${plural(hiddenBags, "bag")})`}</span>
          <span class="hidden group-open:inline">
            {`Hide ${plural(hidden.length, "more roaster")} (${plural(hiddenBags, "bag")})`}
          </span>
        </summary>
        <div class="mt-1 grid">
          {#each hidden as bar}{@render row(bar)}{/each}
        </div>
      </details>{/if}
  </div>
</figure>
