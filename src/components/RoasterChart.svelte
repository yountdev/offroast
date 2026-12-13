<script lang="ts">
  import { route } from "../lib/client";
  import type { RoasterBar } from "../lib/db/stats";
  import { STATE_LABEL, plural } from "../lib/ui";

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
</script>

<figure data-chart class="m-0 rounded-md border border-line bg-surface px-[1.2rem] py-[1.1rem] font-ui">
  <figcaption class="mb-2 flex flex-wrap justify-between gap-x-4 gap-y-2">
    <span class="font-semibold">Bags per roaster, all time, by state</span>
    <span class="flex flex-wrap gap-x-[0.9rem] gap-y-[0.4rem] text-[0.85rem] text-muted">
      {#each order as s}<span class="inline-flex items-center gap-[0.35rem]">
          <i class="size-[0.7rem] rounded-[3px]" style={`background: var(--color-mark-${s})`}></i>
          {STATE_LABEL[s]}
        </span>{/each}
    </span>
  </figcaption>
  <p data-tip-out class="invisible mt-0 mb-2 min-h-[1.3rem] text-[0.85rem] text-muted" role="status" aria-live="polite"></p>
  <div data-rows class="grid gap-[0.15rem]">
    {#each shown as bar}{#if bar.id !== null}<a
          href={route(`/all?roaster=${bar.id}`)}
          data-row
          class="grid grid-cols-[minmax(5.5rem,9rem)_1fr] items-center gap-3 rounded-md px-[0.35rem] py-[0.3rem] text-left text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent data-on:bg-sunken hover:bg-sunken"
          data-tip={tip(bar)}
          aria-label={tip(bar)}
        >
          <span class="truncate">{bar.name}</span>
          <span class="flex items-center gap-[0.45rem]">
            <span class="flex h-[0.9rem] gap-[2px]" style={`width: ${(bar.total / max) * 100}%`}>
              {#each order.filter((s) => bar.counts[s]) as s}
                <span class="min-w-[3px] last:rounded-r-[4px]" style={`flex: ${bar.counts[s]}; background: var(--color-mark-${s})`}
                ></span>{/each}
            </span>
            <span class="tabular-nums text-muted">{bar.total}</span>
          </span>
        </a>{:else}<div
          role="img"
          data-row
          class="grid grid-cols-[minmax(5.5rem,9rem)_1fr] items-center gap-3 rounded-md px-[0.35rem] py-[0.3rem] text-left text-[0.88rem] text-ink transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent data-on:bg-sunken hover:bg-sunken"
          data-tip={tip(bar)}
          aria-label={tip(bar)}
        >
          <span class="truncate">{bar.name}</span>
          <span class="flex items-center gap-[0.45rem]">
            <span class="flex h-[0.9rem] gap-[2px]" style={`width: ${(bar.total / max) * 100}%`}>
              {#each order.filter((s) => bar.counts[s]) as s}
                <span class="min-w-[3px] last:rounded-r-[4px]" style={`flex: ${bar.counts[s]}; background: var(--color-mark-${s})`}
                ></span>{/each}
            </span>
            <span class="tabular-nums text-muted">{bar.total}</span>
          </span>
        </div>{/if}{/each}
    {#if hidden.length > 0}<details class="group mt-2">
        <summary
          class="muted inline-flex cursor-pointer items-center px-[0.35rem] py-[0.3rem] text-[0.85rem] tabular-nums hover:text-ink pointer-coarse:min-h-11"
        >
          <span class="group-open:hidden">{`Show ${plural(hidden.length, "more roaster")} (${plural(hiddenBags, "bag")})`}</span>
          <span class="hidden group-open:inline">
            {`Hide ${plural(hidden.length, "more roaster")} (${plural(hiddenBags, "bag")})`}
          </span>
        </summary>
        <div class="mt-1 grid gap-[0.15rem]">
          {#each hidden as bar}{#if bar.id !== null}<a
                href={route(`/all?roaster=${bar.id}`)}
                data-row
                class="grid grid-cols-[minmax(5.5rem,9rem)_1fr] items-center gap-3 rounded-md px-[0.35rem] py-[0.3rem] text-left text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent data-on:bg-sunken hover:bg-sunken"
                data-tip={tip(bar)}
                aria-label={tip(bar)}
              >
                <span class="truncate">{bar.name}</span>
                <span class="flex items-center gap-[0.45rem]">
                  <span class="flex h-[0.9rem] gap-[2px]" style={`width: ${(bar.total / max) * 100}%`}>
                    {#each order.filter((s) => bar.counts[s]) as s}
                      <span
                        class="min-w-[3px] last:rounded-r-[4px]"
                        style={`flex: ${bar.counts[s]}; background: var(--color-mark-${s})`}
                      ></span>{/each}
                  </span>
                  <span class="tabular-nums text-muted">{bar.total}</span>
                </span>
              </a>{:else}<div
                role="img"
                data-row
                class="grid grid-cols-[minmax(5.5rem,9rem)_1fr] items-center gap-3 rounded-md px-[0.35rem] py-[0.3rem] text-left text-[0.88rem] text-ink transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent data-on:bg-sunken hover:bg-sunken"
                data-tip={tip(bar)}
                aria-label={tip(bar)}
              >
                <span class="truncate">{bar.name}</span>
                <span class="flex items-center gap-[0.45rem]">
                  <span class="flex h-[0.9rem] gap-[2px]" style={`width: ${(bar.total / max) * 100}%`}>
                    {#each order.filter((s) => bar.counts[s]) as s}
                      <span
                        class="min-w-[3px] last:rounded-r-[4px]"
                        style={`flex: ${bar.counts[s]}; background: var(--color-mark-${s})`}
                      ></span>{/each}
                  </span>
                  <span class="tabular-nums text-muted">{bar.total}</span>
                </span>
              </div>{/if}{/each}
        </div>
      </details>{/if}
  </div>
  <details class="mt-3">
    <summary class="muted inline-flex cursor-pointer items-center text-[0.88rem] hover:text-ink pointer-coarse:min-h-11">
      Show as a table
    </summary>
    <div class="mt-[0.6rem] overflow-x-auto">
      <table class="w-full border-collapse text-[0.85rem]">
        <thead>
          <tr>
            <th class="border-b border-line px-[0.4rem] py-[0.35rem] text-left font-medium text-muted">Roaster</th>
            {#each order as s}<th class="border-b border-line px-[0.4rem] py-[0.35rem] text-right font-medium tabular-nums text-muted">
                {STATE_LABEL[s]}
              </th>{/each}
            <th class="border-b border-line px-[0.4rem] py-[0.35rem] text-right font-medium tabular-nums text-muted">Total</th>
          </tr>
        </thead>
        <tbody>
          {#each bars as bar}<tr>
              <td class="border-b border-line px-[0.4rem] py-[0.35rem] text-left">{bar.name}</td>
              {#each order as s}<td class="border-b border-line px-[0.4rem] py-[0.35rem] text-right tabular-nums">
                  {bar.counts[s]}
                </td>{/each}
              <td class="border-b border-line px-[0.4rem] py-[0.35rem] text-right tabular-nums">{bar.total}</td>
            </tr>{/each}
        </tbody>
      </table>
    </div>
  </details>
</figure>
