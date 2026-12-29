<script lang="ts" module>
  export interface Slice {
    key: string;
    label: string;
    count: number;
    color: string;
    href?: string;
    /** Turns the legend row into a button that switches the card to its bars view. */
    showsBars?: boolean;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";

  interface Props {
    title: string;
    slices: Slice[];
    unit?: [string, string];
    /** Shown in the center when slices overlap, such as a bag counted under two processes. */
    centerTotal?: number;
  }

  let { title, slices, unit = ["bag", "bags"], centerTotal }: Props = $props();
  const shown = $derived(slices.filter((s) => s.count > 0));
  const total = $derived(shown.reduce((n, s) => n + s.count, 0));
  const center = $derived(centerTotal ?? total);
  const pct = (n: number) => Math.round((n / center) * 100);

  const R = 50;
  const r = 33;
  const GAP = 1.8;
  const MIN = (4 * Math.PI) / 180;
  const TAU = Math.PI * 2;
  const pt = (rad: number, a: number) => `${(50 + rad * Math.cos(a)).toFixed(3)} ${(50 + rad * Math.sin(a)).toFixed(3)}`;

  // Gaps keep a constant width, so the inner edge needs a wider angle than the outer one.
  function sector(a0: number, a1: number, gap = GAP, outer = R, inner = r) {
    const po = Math.asin(gap / 2 / outer);
    const pi = Math.asin(gap / 2 / inner);
    const large = a1 - a0 - 2 * po > Math.PI ? 1 : 0;
    return `M${pt(outer, a0 + po)}A${outer} ${outer} 0 ${large} 1 ${pt(outer, a1 - po)}L${pt(inner, a1 - pi)}A${inner} ${inner} 0 ${large} 0 ${pt(inner, a0 + pi)}Z`;
  }

  // Small slices get a minimum sweep so they stay visible; the rest share what's left in proportion.
  const arcs = $derived.by(() => {
    if (shown.length === 1) {
      return [{ ...shown[0], hit: "", d: `M0 50a50 50 0 1 0 100 0a50 50 0 1 0-100 0ZM${50 - r} 50a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0Z` }];
    }
    const small = shown.filter((s) => (s.count / total) * TAU < MIN);
    const bigTotal = total - small.reduce((n, s) => n + s.count, 0);
    const spare = TAU - small.length * MIN;
    let a = -Math.PI / 2;
    return shown.map((s) => {
      const sweep = (s.count / total) * TAU < MIN ? MIN : (s.count / bigTotal) * spare;
      // The hit area has no gap and a slightly wider ring, so hover doesn't drop between slices.
      const arc = { ...s, d: sector(a, a + sweep), hit: sector(a, a + sweep, 0, R + 3, r - 3) };
      a += sweep;
      return arc;
    });
  });
  const row =
    "col-span-4 -mx-1.5 grid min-h-8 grid-cols-subgrid items-center rounded-md border-0 bg-transparent px-1.5 text-left font-ui text-ui text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken data-on:bg-sunken pointer-coarse:min-h-11";
  const hasLinks = $derived(shown.some((s) => Boolean(s.href && !s.showsBars)));
</script>

{#snippet cells(s: Slice)}
  <i class="size-[0.7rem] rounded-[3px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-ink)_12%,transparent)]" style={`background: ${s.color}`}></i>
  <span
    class={s.showsBars
      ? "wrap-break-word underline decoration-line decoration-1 underline-offset-[0.2em]"
      : s.href
        ? "wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-data-on:underline group-focus-visible:underline"
        : "wrap-break-word"}>{s.label}</span
  >
  <span class="pl-4 text-right tabular-nums">{s.count}</span>
  {#if hasLinks}<span class="inline-flex min-w-[2.4rem] items-center justify-end gap-1 text-right text-label tabular-nums text-muted">
      <span>{pct(s.count)}%</span>
      {#if s.href && !s.showsBars}<span
          aria-hidden="true"
          class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-data-on:opacity-100 group-focus-visible:opacity-100"
          ><Icon name="caret-right" size={12} /></span
        >{:else}<span aria-hidden="true" class="inline-block w-3"></span>{/if}
    </span>{:else}<span class="min-w-[2.4rem] text-right text-label tabular-nums text-muted">{pct(s.count)}%</span>{/if}
{/snippet}

<!-- Side by side once the card fits the donut and a legend; narrower cards stack it over a full-width legend. -->
<div data-donut class="flex flex-1 flex-col items-center justify-center gap-x-7 gap-y-4 @[23rem]:flex-row @[23rem]:justify-start">
  <div class="relative size-[8.5rem] shrink-0 @[30rem]:size-[9.5rem]">
    <svg viewBox="0 0 100 100" class="block size-full overflow-visible" aria-hidden="true">
      {#each arcs as a (a.key)}{#if a.href && !a.showsBars}<a
          href={a.href}
          tabindex="-1"
          class="cursor-pointer"
          data-slice={a.key}
          data-label={a.label}
          data-pct={`${pct(a.count)}%`}
          >{#if a.hit}<path data-hit d={a.hit} fill="transparent" />{/if}<path d={a.d} fill={a.color} fill-rule="evenodd" /></a
        >{:else}<g
          class={a.showsBars ? "cursor-pointer" : ""}
          data-view-set={a.showsBars ? "bars" : undefined}
          data-slice={a.key}
          data-label={a.label}
          data-pct={`${pct(a.count)}%`}
          >{#if a.hit}<path data-hit d={a.hit} fill="transparent" />{/if}<path d={a.d} fill={a.color} fill-rule="evenodd" /></g
        >{/if}{/each}
    </svg>
    <div class="pointer-events-none absolute inset-0 grid place-content-center justify-items-center text-center" aria-hidden="true">
      <span data-center-value data-default={center} class="text-stat leading-none font-bold tabular-nums text-ink">{center}</span>
      <span
        data-center-label
        data-default={center === 1 ? unit[0] : unit[1]}
        class="mt-1 line-clamp-2 max-w-[5.25rem] text-label leading-tight text-muted">{center === 1 ? unit[0] : unit[1]}</span
      >
    </div>
  </div>
  <ul
    class="m-0 grid w-full list-none grid-cols-[0.7rem_minmax(0,1fr)_auto_auto] gap-x-2 p-0 @[23rem]:w-fit @[23rem]:max-w-full @[23rem]:grid-cols-[0.7rem_minmax(min-content,max-content)_auto_auto]"
  >
    {#each shown as s (s.key)}<li class="col-span-4 grid grid-cols-subgrid border-t border-line/60 first:border-t-0 @[23rem]:border-t-0">
        {#if s.showsBars}<button type="button" data-view-set="bars" data-slice={s.key} class={`${row} cursor-pointer`}>{@render cells(s)}</button
          >{:else if s.href}<a
            href={s.href}
            data-slice={s.key}
            class={`${row} group cursor-pointer focus-visible:outline-2 focus-visible:outline-accent`}>{@render cells(s)}</a
          >{:else}<div data-slice={s.key} class={row}>{@render cells(s)}</div>{/if}
      </li>{/each}
  </ul>
</div>
