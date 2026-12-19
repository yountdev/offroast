<script lang="ts">
  import { route } from "../lib/client";
  import StatBarCard from "../components/StatBarCard.svelte";
  import RoasterChart from "../components/RoasterChart.svelte";
  import Donut from "../components/Donut.svelte";
  import { ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../shared/rest-window";
  import { summarizeOpening } from "../lib/opening";
  import { pastRewindYears } from "../lib/rewind";
  import { compareFamilies, FAMILY_LABEL, FAMILY_TONE, STATE_LABEL, plural } from "../lib/ui";
  import Spend from "../components/pricing/Spend.svelte";
  import type { loadStats } from "./Stats";
  export let data: Awaited<ReturnType<typeof loadStats>>;
  const { today, showRewind, rewindYear, rewindInNav, stats, roasters, roasterCutoff, showRoastLevel, allBags, dateRows, spend } = data;
  const stateSlices = (["sealed", "open", "frozen"] as const).map((state) => ({
    key: state,
    label: STATE_LABEL[state],
    count: allBags.filter((b) => b.state === state).length,
    color: `var(--color-mark-${state})`,
  }));
  const levelSlices = ROAST_LEVELS.map((level, i) => ({
    key: level,
    label: ROAST_LEVEL_LABEL[level],
    count: allBags.filter((b) => b.roast_level === level).length,
    color: `var(--color-roast-${i + 1})`,
  }));
  const emptyCount = allBags.filter((b) => b.state === "empty").length;
  const unleveled = allBags.filter((b) => !b.roast_level).length;
  const roasterCount = roasters.filter((r) => r.id !== null).length;
  const pastYears = dateRows ? pastRewindYears(dateRows.results, today) : [];
  const opening = summarizeOpening(allBags);
  const showOpening = opening.rest !== null || opening.finish !== null;
  // With roast level off, the opening card sits beside the one donut instead of above both.
  const pair = showOpening && !showRoastLevel;
  const families = [...stats.families].sort((a, b) => compareFamilies(a.family, b.family));
  const maxFamily = Math.max(1, ...families.map((f) => f.bags));
  // The header shows Rewind on desktop all season and on phones only in December.
  const rewindButton = !rewindInNav ? "" : today.slice(5, 7) === "12" ? "hidden" : "md:hidden";
  const section = "mb-10 scroll-mt-4 outline-none";
  const sectionHead = "mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1";
  const barCards = [
    { title: "Origins", unit: ["origin"], items: stats.origins, donut: "origins" },
    { title: "Processes", unit: ["process", "processes"], items: stats.processes, donut: "processes", bagTotal: allBags.filter((b) => b.processing.length > 0).length, note: "A bag with two processes counts in both." },
    { title: "Varieties", unit: ["variety", "varieties"], items: stats.varieties },
    { title: "Regions", unit: ["region"], items: stats.regions },
    { title: "Producers", unit: ["producer"], items: stats.producers },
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
        class="font-ui text-[0.9rem] text-muted no-underline hover:text-ink hover:underline"
      >
        {pastYears.length === 1 ? `${pastYears[0]} Rewind` : "Past rewinds"}
      </a>{:else}{null}{/if}{/if}
</div>

<nav aria-label="Sections" class="-mt-2 mb-6 -mx-5 flex gap-5 overflow-x-auto px-5 font-ui text-[0.9rem] whitespace-nowrap [scrollbar-width:none] sm:mx-0 sm:px-0">
  {#each [["roasters", "Roasters"], ["coffees", "Coffees"], ...(families.length > 0 ? [["flavors", "Flavors"]] : []), ...(spend ? [["spending", "Spending"]] : [])] as [id, label]}<a
      href={`#${id}`}
      data-jump
      class="inline-flex min-h-8 items-center text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink pointer-coarse:min-h-11">{label}</a
    >{/each}
</nav>

{#if showOpening || allBags.length > 0}<div class={`mb-10 grid gap-4 ${showOpening || showRoastLevel ? "md:grid-cols-2" : ""} ${showOpening && !pair ? "xl:grid-cols-[minmax(15rem,0.75fr)_1fr_1fr]" : ""}`}>
  {#if showOpening}<section class={`rounded-md border border-line bg-surface px-5 py-4 font-ui ${pair ? "" : "md:col-span-2 xl:col-span-1"}`}>
    <h2 class="mt-0 mb-3 text-[1.05rem] font-semibold">Opening and finishing</h2>
    <dl class={`m-0 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 ${pair ? "md:grid-cols-1 md:gap-y-5" : "xl:grid-cols-1 xl:gap-y-5"}`}>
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
  {#if allBags.length > 0}<Donut
      id="state"
      title="Bags on hand"
      slices={stateSlices}
      unit={["on hand", "on hand"]}
      note={emptyCount > 0 ? `Not counting ${plural(emptyCount, "empty bag")}` : ""}
      empty="Nothing on hand right now."
    />
    {#if showRoastLevel}<Donut id="roast" title="Roast level" slices={levelSlices} note={unleveled > 0 ? `${plural(unleveled, "bag")} without a level` : ""} empty="No roast levels set yet." />{/if}{/if}
</div>{/if}

<section id="roasters" tabindex="-1" class={section} aria-labelledby="roasters-title">
  <div class={sectionHead}>
    <h2 id="roasters-title" class="m-0 text-[1.25rem]">Roasters</h2>
    {#if roasterCount > 0}<span class="muted text-[0.85rem]">{plural(roasterCount, "roaster")}</span>{/if}
  </div>
  <RoasterChart bars={roasters} threshold={roasterCutoff} />
</section>

<section id="coffees" tabindex="-1" class={section} aria-labelledby="coffees-title">
  <div class={sectionHead}>
    <h2 id="coffees-title" class="m-0 text-[1.25rem]">Coffees</h2>
  </div>
  <div class="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-6">
    {#each shownCards as card, i}
      <StatBarCard class={`${span(i)} ${"donut" in card ? "self-stretch" : ""}`} title={card.title} unit={[...card.unit]} items={card.items} donut={"donut" in card ? card.donut : undefined} bagTotal={"bagTotal" in card ? card.bagTotal : undefined} note={"note" in card ? card.note : undefined} />
    {/each}
  </div>
</section>

{#if families.length > 0}<section id="flavors" tabindex="-1" class={section} aria-labelledby="flavors-title">
  <div class={sectionHead}>
    <h2 id="flavors-title" class="m-0 text-[1.25rem]">Flavors</h2>
    <span class="muted text-[0.85rem]">{plural(stats.families.reduce((n, f) => n + f.notes.length, 0) + stats.unclassifiedNotes.length, "tasting note")}</span>
  </div>
  <div class="mb-4 rounded-md border border-line bg-surface px-5 py-4 font-ui">
    <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="m-0 text-[1.05rem] font-semibold">Flavor families</h3>
      <span class="muted text-[0.82rem]">Bags with at least one note in each family</span>
    </div>
    <div class="-mx-1.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-y-[0.2rem]">
      {#each families as f}<div
          class={`tone-${FAMILY_TONE[f.family]} col-span-2 grid grid-cols-subgrid items-center gap-x-3 px-1.5 py-[0.32rem] text-[0.88rem] text-ink`}
        >
          <span class="justify-self-start chip font-medium">{FAMILY_LABEL[f.family]}</span>
          <span class="flex items-center gap-2.5">
            <span
              class="h-[0.8rem] min-w-[4px] rounded-r-[4px]"
              style={`width: ${(f.bags / maxFamily) * 100}%; background: var(--tone-bar)`}
            ></span>
            <span class="text-[0.82rem] tabular-nums text-muted">{f.bags}</span>
          </span>
        </div>{/each}
    </div>
  </div>

  <h3 class="mt-6 mb-1 text-[1.05rem] font-semibold">Tasting notes by family</h3>
  <p class="muted mt-0 mb-3 font-ui text-[0.82rem]">Bags with each note.</p>
  <div class="columns-[18rem] gap-4">
    {#each families as f}{@const top = f.notes.slice(0, 12)}{@const rest = f.notes.slice(12)}
      <section class={`tone-${FAMILY_TONE[f.family]} mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui`}>
        <div class="mb-2.5 flex items-baseline justify-between gap-2">
          <h4 class="m-0 text-[1rem] font-semibold">{FAMILY_LABEL[f.family]}</h4>
          <span class="muted text-[0.82rem] tabular-nums">{plural(f.notes.length, "note")}</span>
        </div>
        <div class="chips">
          {#each top as n}<span class="chip">
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </span>{/each}
        </div>
        {#if rest.length > 0}<details class="group mt-2.5">
            <summary class="muted inline-flex cursor-pointer items-center text-[0.82rem] hover:text-ink pointer-coarse:min-h-11">
              <span class="group-open:hidden">{`Show ${rest.length} more`}</span>
              <span class="hidden group-open:inline">{`Hide ${rest.length} more`}</span>
            </summary>
            <div class="chips mt-2">
              {#each rest as n}<span class="chip">
                  {n.name}
                  <span class="tabular-nums">{n.bags}</span>
                </span>{/each}
            </div>
          </details>{/if}
      </section>{/each}
    {#if stats.unclassifiedNotes.length > 0}<section class="mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui">
        <div class="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <h4 class="m-0 text-[1rem] font-semibold">Unassigned</h4>
          <span class="flex items-baseline gap-2.5 text-[0.82rem]">
            <span class="muted tabular-nums">{plural(stats.unclassifiedNotes.length, "note")}</span>
            <a href={route("/settings/notes")} class="no-underline hover:underline">Assign in Settings</a>
          </span>
        </div>
        <div class="chips">
          {#each stats.unclassifiedNotes as n}<span class="chip chip-plain">
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </span>{/each}
        </div>
      </section>{/if}
  </div>
</section>{/if}

{#if spend}<section id="spending" tabindex="-1" class="scroll-mt-4 outline-none">
    <Spend {spend} />
  </section>{/if}
