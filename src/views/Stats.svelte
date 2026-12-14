<script lang="ts">
  import { route } from "../lib/client";
  import StatBarCard from "../components/StatBarCard.svelte";
  import { summarizeOpening } from "../lib/opening";
  import { pastRewindYears } from "../lib/rewind";
  import { compareFamilies, FAMILY_LABEL, FAMILY_TONE, plural } from "../lib/ui";
  import Spend from "../components/pricing/Spend.svelte";
  import type { loadStats } from "./Stats";
  export let data: Awaited<ReturnType<typeof loadStats>>;
  const { today, showRewind, rewindYear, rewindInNav, stats, allBags, dateRows, spend } = data;
  const pastYears = dateRows ? pastRewindYears(dateRows.results, today) : [];
  const opening = summarizeOpening(allBags);
  const showOpening = opening.rest !== null || opening.finish !== null;
  const families = [...stats.families].sort((a, b) => compareFamilies(a.family, b.family));
  const maxFamily = Math.max(1, ...families.map((f) => f.bags));
  // The header shows Rewind on desktop all season and on phones only in December.
  const rewindButton = !rewindInNav ? "" : today.slice(5, 7) === "12" ? "hidden" : "md:hidden";
  const barCards = [
    { title: "Origins", unit: ["origin"], items: stats.origins, filterKey: "origin" },
    { title: "Processes", unit: ["process", "processes"], items: stats.processes, filterKey: "processing" },
    { title: "Varieties", unit: ["variety", "varieties"], items: stats.varieties, filterKey: "varietal" },
    { title: "Regions", unit: ["region"], items: stats.regions, filterKey: "region" },
    { title: "Producers", unit: ["producer"], items: stats.producers, filterKey: "producer" },
  ] as const;
  const shownCards = barCards.filter((c, i) => i < 3 || c.items.length > 0);
  // Six-column grid on wide screens: rows of two or three cards with no empty slots.
  const span = (i: number) => {
    const n = shownCards.length;
    const wide = n === 4 || (n === 5 && i < 2) ? "lg:col-span-3" : "lg:col-span-2";
    return `${wide} ${n % 2 === 1 && i === n - 1 ? "md:col-span-2" : ""}`;
  };
</script>

<div class="page-head">
  <div>
    <h1 class="page-title">Stats</h1>
    <p class="muted m-0 mt-1 font-ui text-[0.9rem]">All {plural(allBags.length, "bag")}, all time</p>
  </div>
  {#if showRewind}<a href={route("/rewind")} class={`btn btn-quiet btn-small ${rewindButton}`}>
      {rewindYear} Rewind
    </a>{:else}{#if pastYears.length > 0}<a
        href={route(`/rewind?year=${pastYears[0]}`)}
        class="font-ui text-[0.86rem] text-muted no-underline hover:text-ink hover:underline"
      >
        {pastYears.length === 1 ? `${pastYears[0]} Rewind` : "Past rewinds"}
      </a>{:else}{null}{/if}{/if}
</div>

<div class="mb-8 grid items-start gap-4 md:grid-cols-2 lg:grid-cols-6">
  {#each shownCards as card, i}
    <StatBarCard class={span(i)} title={card.title} unit={[...card.unit]} items={card.items} filterKey={card.filterKey} />
  {/each}
</div>

{#if showOpening}<section class="mb-8 rounded-md border border-line bg-surface px-5 py-4 font-ui">
    <h2 class="mt-0 mb-3 text-[1.05rem] font-semibold">Opening and finishing</h2>
    <dl class="m-0 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {#if opening.rest}<div>
          <dt class="text-[0.82rem] text-muted">Rest at opening</dt>
          <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink tabular-nums">{plural(opening.rest.median, "day")}</dd>
          <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
            Median across {plural(opening.rest.count, "bag")}, average {plural(opening.rest.average, "day")}
          </dd>
        </div>{/if}
      {#if opening.finish}<div>
          <dt class="text-[0.82rem] text-muted">Days to finish</dt>
          <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold text-ink tabular-nums">{plural(opening.finish.median, "day")}</dd>
          <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">
            Median across {plural(opening.finish.count, "bag")}, average {plural(opening.finish.average, "day")}
          </dd>
        </div>{/if}
    </dl>
  </section>{/if}

{#if spend}<Spend {spend} />{/if}

{#if families.length > 0}<section class="mb-8 rounded-md border border-line bg-surface px-5 py-4 font-ui">
    <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="m-0 text-[1.05rem] font-semibold">Flavor families</h2>
      <span class="muted text-[0.82rem]">Bags with at least one note in each family</span>
    </div>
    <div class="grid gap-[0.2rem]">
      {#each families as f}<a
          href={route(`/all?family=${f.family}`)}
          class={`tone-${FAMILY_TONE[f.family]} grid grid-cols-[minmax(7rem,9.5rem)_1fr] items-center gap-3 rounded-md px-1.5 py-[0.32rem] text-[0.88rem] text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken`}
        >
          <span class="justify-self-start chip font-medium">{FAMILY_LABEL[f.family]}</span>
          <span class="flex items-center gap-2.5">
            <span
              class="h-[0.8rem] min-w-[4px] rounded-r-[4px]"
              style={`width: ${(f.bags / maxFamily) * 100}%; background: var(--tone-bar)`}
            ></span>
            <span class="text-[0.82rem] tabular-nums text-muted">{f.bags}</span>
          </span>
        </a>{/each}
    </div>
  </section>{/if}

{#if families.length > 0}
  <h2 class="mt-2 mb-4 text-[1.25rem]">Tasting notes by family</h2>
  <div class="columns-[18rem] gap-4">
    {#each families as f}{@const top = f.notes.slice(0, 12)}{@const rest = f.notes.slice(12)}
      <section class={`tone-${FAMILY_TONE[f.family]} mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui`}>
        <div class="mb-2.5 flex items-baseline justify-between gap-2">
          <a href={route(`/all?family=${f.family}`)} class="text-[1rem] font-semibold text-ink no-underline hover:underline">
            {FAMILY_LABEL[f.family]}
          </a>
          <span class="muted text-[0.82rem] tabular-nums">{plural(f.notes.length, "note")}</span>
        </div>
        <div class="chips">
          {#each top as n}<a href={route(`/all?note=${n.id}`)} class="chip no-underline hover:underline">
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </a>{/each}
        </div>
        {#if rest.length > 0}<details class="group mt-2.5">
            <summary class="muted inline-flex cursor-pointer items-center text-[0.82rem] hover:text-ink pointer-coarse:min-h-11">
              <span class="group-open:hidden">{`Show ${rest.length} more`}</span>
              <span class="hidden group-open:inline">{`Hide ${rest.length} more`}</span>
            </summary>
            <div class="chips mt-2">
              {#each rest as n}<a href={route(`/all?note=${n.id}`)} class="chip no-underline hover:underline">
                  {n.name}
                  <span class="tabular-nums">{n.bags}</span>
                </a>{/each}
            </div>
          </details>{/if}
      </section>{/each}
    {#if stats.unclassifiedNotes.length > 0}<section class="mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui">
        <div class="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <h3 class="m-0 text-[1rem] font-semibold">Unassigned</h3>
          <span class="flex items-baseline gap-2.5 text-[0.82rem]">
            <span class="muted tabular-nums">{plural(stats.unclassifiedNotes.length, "note")}</span>
            <a href={route("/settings/notes")} class="no-underline hover:underline">Assign in Settings</a>
          </span>
        </div>
        <div class="chips">
          {#each stats.unclassifiedNotes as n}<a
              href={route(`/all?note=${n.id}`)}
              class="chip chip-plain no-underline hover:border-muted hover:text-ink"
            >
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </a>{/each}
        </div>
      </section>{/if}
  </div>
{/if}
