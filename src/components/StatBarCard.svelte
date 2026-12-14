<script lang="ts">
  import { route } from "../lib/client";
  import { plural } from "../lib/ui";
  import type { NamedCount, RegionCount, TextCount } from "../lib/db/stats";

  interface Props {
    title: string;
    unit: [one: string, many?: string];
    items: (NamedCount | TextCount | RegionCount)[];
    filterKey: "origin" | "processing" | "varietal" | "region" | "producer";
    limit?: number;
    class?: string;
  }

  let { title, unit, items, filterKey, limit = 8, class: className = "" }: Props = $props();
  const max = $derived(Math.max(1, ...items.map((i) => i.bags)));
  const shown = $derived(items.slice(0, limit));
  const hidden = $derived(items.slice(limit));
  const href = (item: NamedCount | TextCount | RegionCount) => {
    const params = new URLSearchParams({ [filterKey]: "id" in item ? String(item.id) : item.name });
    if ("origin_id" in item && item.origin_id) params.set("origin", String(item.origin_id));
    return `/all?${params}`;
  };
  const label = (item: NamedCount | TextCount | RegionCount) => ("label" in item ? item.label : item.name);
</script>

<section class={`${className} rounded-md border border-line bg-surface px-5 py-4 font-ui`}>
  <div class="mb-3 flex items-baseline justify-between gap-2">
    <h2 class="m-0 text-[1.05rem] font-semibold">{title}</h2>
    <span class="muted text-[0.82rem]">{plural(items.length, ...unit)}</span>
  </div>
  {#if items.length === 0}<p class="muted m-0 text-[0.9rem]">No data yet.</p>{:else}<div class="grid gap-[0.15rem]">
      {#each shown as item}<a
          href={route(href(item))}
          class="grid grid-cols-[minmax(5.5rem,8.5rem)_1fr] items-center gap-3 rounded-md px-1.5 py-[0.3rem] text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken"
        >
          <span class="truncate">{label(item)}</span>
          <span class="flex items-center gap-2">
            <span
              class="h-[0.7rem] min-w-[4px] rounded-r-[3px]"
              style={`width: ${(item.bags / max) * 100}%; background: color-mix(in srgb, var(--color-muted) 65%, var(--color-line))`}
            ></span>
            <span class="text-[0.82rem] tabular-nums text-muted">{item.bags}</span>
          </span>
        </a>{/each}
      {#if hidden.length > 0}<details class="group mt-1.5">
          <summary
            class="muted inline-flex cursor-pointer items-center px-1.5 py-1 text-[0.83rem] tabular-nums hover:text-ink pointer-coarse:min-h-11"
          >
            <span class="group-open:hidden">{`Show ${hidden.length} more`}</span>
            <span class="hidden group-open:inline">{`Hide ${hidden.length} more`}</span>
          </summary>
          <div class="mt-1 grid gap-[0.15rem]">
            {#each hidden as item}<a
                href={route(href(item))}
                class="grid grid-cols-[minmax(5.5rem,8.5rem)_1fr] items-center gap-3 rounded-md px-1.5 py-[0.3rem] text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken"
              >
                <span class="truncate">{label(item)}</span>
                <span class="flex items-center gap-2">
                  <span
                    class="h-[0.7rem] min-w-[4px] rounded-r-[3px]"
                    style={`width: ${(item.bags / max) * 100}%; background: color-mix(in srgb, var(--color-muted) 65%, var(--color-line))`}
                  ></span>
                  <span class="text-[0.82rem] tabular-nums text-muted">{item.bags}</span>
                </span>
              </a>{/each}
          </div>
        </details>{/if}
    </div>{/if}
</section>
