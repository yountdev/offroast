<script lang="ts">
  import { plural } from "../lib/ui";

  export interface Slice {
    key: string;
    label: string;
    count: number;
    color: string;
    href?: string;
  }

  interface Props {
    title: string;
    slices: Slice[];
    note?: string;
    empty?: string;
  }

  let { title, slices, note = "", empty = "No data yet." }: Props = $props();
  const shown = $derived(slices.filter((s) => s.count > 0));
  const total = $derived(shown.reduce((n, s) => n + s.count, 0));
  const pct = (n: number) => Math.round((n / total) * 100);
  // Circumference of 100 so each slice's dash length is its percentage.
  const R = 15.9155;
  const GAP = 1.2;
  const arcs = $derived.by(() => {
    let start = 0;
    return shown.map((s) => {
      const len = (s.count / total) * 100;
      const arc = { ...s, len: Math.max(len - (shown.length > 1 ? GAP : 0), 0.4), offset: 25 - start };
      start += len;
      return arc;
    });
  });
</script>

<section class="@container flex flex-col rounded-md border border-line bg-surface px-5 py-4 font-ui">
  <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <h2 class="m-0 text-[1.05rem] font-semibold">{title}</h2>
    {#if note}<span class="muted text-[0.82rem]">{note}</span>{/if}
  </div>
  {#if total === 0}<p class="muted m-0 text-[0.9rem]">{empty}</p>{:else}<div
      class="grid flex-1 content-center items-center gap-x-6 gap-y-4 @[24rem]:grid-cols-[7.5rem_minmax(0,1fr)]"
    >
      <svg viewBox="0 0 42 42" class="mx-auto block size-[7.5rem] @[24rem]:mx-0" role="img" aria-label={`${title}: ${shown.map((s) => `${s.label} ${s.count}`).join(", ")}`}>
        {#each arcs as a (a.key)}<circle
            cx="21"
            cy="21"
            r={R}
            fill="none"
            stroke={a.color}
            stroke-width="5.5"
            stroke-dasharray={`${a.len} ${100 - a.len}`}
            stroke-dashoffset={a.offset}
          ><title>{`${a.label}: ${plural(a.count, "bag")}, ${pct(a.count)}%`}</title></circle>{/each}
        <text x="21" y="21" text-anchor="middle" class="fill-ink text-[8.5px] font-bold tabular-nums">{total}</text>
        <text x="21" y="27" text-anchor="middle" class="fill-muted text-[3.6px]">{total === 1 ? "bag" : "bags"}</text>
      </svg>
      <ul class="m-0 mx-auto grid w-full max-w-[18rem] list-none @[24rem]:mx-0 @[24rem]:max-w-[24rem] gap-0.5 p-0 text-[0.88rem]">
        {#each shown as s (s.key)}<li>
            <svelte:element
              this={s.href ? "a" : "div"}
              href={s.href}
              class="grid grid-cols-[0.7rem_minmax(0,1fr)_auto_2.75rem] min-h-8 items-center gap-x-2 rounded-md px-1.5 py-[0.3rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken pointer-coarse:min-h-11"
            >
              <i class="size-[0.7rem] rounded-[3px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-ink)_12%,transparent)]" style={`background: ${s.color}`}></i>
              <span>{s.label}</span>
              <span class="tabular-nums">{s.count}</span>
              <span class="text-right text-[0.82rem] tabular-nums text-muted">{pct(s.count)}%</span>
            </svelte:element>
          </li>{/each}
      </ul>
    </div>{/if}
</section>
