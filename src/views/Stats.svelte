<script lang="ts">
  import { route } from "../lib/client";
  import StatBarCard from "../components/StatBarCard.svelte";
  import RoasterChart from "../components/RoasterChart.svelte";
  import Donut from "../components/Donut.svelte";
  import Icon from "../components/Icon.svelte";
  import { ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../shared/rest-window";
  import { compareFamilies, FAMILY_LABEL, FAMILY_TONE, STATE_LABEL, plural } from "../lib/ui";
  import Spend from "../components/pricing/Spend.svelte";
  import type { loadStats } from "./Stats";
  let { data }: { data: Awaited<ReturnType<typeof loadStats>> } = $props();
  const {
    today,
    showRewind,
    rewindYear,
    rewindInNav,
    stats,
    roasters,
    roasterCutoff,
    showRoastLevel,
    totalBags,
    stateCounts,
    roastLevelCounts,
    unleveledCount,
    processingBagCount,
    opening,
    pastYears,
    spend,
    spendYears,
  } = $derived(data);
  const historyHref = (params: Record<string, string | number | null | undefined>) => {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== null && v !== undefined && v !== "") search.set(k, String(v));
    }
    return route(`/all?${search.toString()}`);
  };
  const stateSlices = $derived(
    (["sealed", "open", "frozen"] as const).map((state) => ({
      key: state,
      label: STATE_LABEL[state],
      count: stateCounts[state],
      color: `var(--color-mark-${state})`,
      href: historyHref({ state }),
    })),
  );
  const levelSlices = $derived(
    ROAST_LEVELS.map((level, i) => ({
      key: level,
      label: ROAST_LEVEL_LABEL[level],
      count: roastLevelCounts[level],
      color: `var(--color-roast-${i + 1})`,
      href: historyHref({ level }),
    })),
  );
  const emptyCount = $derived(stateCounts.empty);
  const unleveled = $derived(unleveledCount);
  const roasterCount = $derived(roasters.filter((r) => r.id !== null).length);
  const showOpening = $derived(opening.rest !== null || opening.finish !== null);
  // With roast level off, the opening card sits beside the one donut instead of above both.
  const pair = $derived(showOpening && !showRoastLevel);
  const families = $derived(
    [...stats.families]
      .sort((a, b) => compareFamilies(a.family, b.family))
      .map((f) => ({ ...f, top: f.notes.slice(0, 12), rest: f.notes.slice(12) })),
  );
  const hasFlavors = $derived(families.length > 0 || stats.unclassifiedNotes.length > 0);
  const maxFamily = $derived(Math.max(1, ...families.map((f) => f.bags)));
  // The header shows Rewind on desktop all season and on phones only in December.
  const rewindButton = $derived(!rewindInNav ? "" : today.slice(5, 7) === "12" ? "hidden" : "md:hidden");
  const section = "mb-10 scroll-mt-4 outline-none";
  const sectionHead = "mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1";
  const barCards = $derived([
    {
      title: "Origins",
      unit: ["origin"],
      items: stats.origins.map((item) => ({ ...item, href: historyHref({ origin: item.id }) })),
      donut: "origins",
    },
    {
      title: "Processes",
      unit: ["process", "processes"],
      items: stats.processes.map((item) => ({ ...item, href: historyHref({ processing: item.id }) })),
      donut: "processes",
      bagTotal: processingBagCount,
      note: "A bag with two processes counts in both.",
    },
    {
      title: "Varieties",
      unit: ["variety", "varieties"],
      items: stats.varieties.map((item) => ({ ...item, href: historyHref({ varietal: item.id }) })),
    },
    {
      title: "Regions",
      unit: ["region"],
      items: stats.regions.map((item) => ({
        ...item,
        href: historyHref({ region: item.name, origin: item.origin_id }),
      })),
    },
    {
      title: "Producers",
      unit: ["producer"],
      items: stats.producers.map((item) => ({ ...item, href: historyHref({ producer: item.name }) })),
    },
  ] as const);
  const shownCards = $derived(barCards.filter((c, i) => i < 3 || c.items.length > 0));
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
    <p class="muted m-0 mt-1 font-ui text-ui">All {plural(totalBags, "bag")}, all time</p>
  </div>
  {#if showRewind}<a href={route("/rewind")} class={`btn btn-quiet btn-small ${rewindButton}`}>
      {rewindYear} Rewind
    </a>{:else}{#if pastYears.length > 0}<a
        href={route(`/rewind?year=${pastYears[0]}`)}
        class="font-ui text-ui text-muted no-underline hover:text-ink hover:underline"
      >
        {pastYears.length === 1 ? `${pastYears[0]} Rewind` : "Past rewinds"}
      </a>{:else}{null}{/if}{/if}
</div>

{#if totalBags === 0}<p class="muted">Charts of your roasters, origins and flavors appear once you <a href={route("/add")}>add a bag</a>.</p>{:else}
<nav aria-label="Sections" class="-mt-2 mb-6 -mx-5 flex gap-5 overflow-x-auto px-5 font-ui text-ui whitespace-nowrap [scrollbar-width:none] sm:mx-0 sm:px-0">
  {#each [["roasters", "Roasters"], ["coffees", "Coffees"], ...(hasFlavors ? [["flavors", "Flavors"]] : []), ...(spend ? [["spending", "Spending"]] : [])] as [id, label]}<a
      href={`#${id}`}
      data-jump
      class="inline-flex min-h-8 items-center text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink pointer-coarse:min-h-11">{label}</a
    >{/each}
</nav>

{#if showOpening || totalBags > 0}<div class={`mb-10 grid gap-4 ${showOpening || showRoastLevel ? "md:grid-cols-2" : ""} ${showOpening && !pair ? "xl:grid-cols-[minmax(15rem,0.75fr)_1fr_1fr]" : ""}`}>
  {#if showOpening}<section class={`rounded-md border border-line bg-surface px-5 py-4 font-ui ${pair ? "" : "md:col-span-2 xl:col-span-1"}`}>
    <h2 class="panel-heading mb-3">Opening and finishing</h2>
    <dl class={`m-0 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 ${pair ? "md:grid-cols-1 md:gap-y-5" : "xl:grid-cols-1 xl:gap-y-5"}`}>
      {#if opening.rest}<div>
          <dt class="text-label text-muted">Rest at opening</dt>
          <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink tabular-nums">{plural(opening.rest.median, "day")}</dd>
          <dd class="m-0 mt-0.5 text-label text-muted">
            Median across {plural(opening.rest.count, "bag")}, average {plural(opening.rest.average, "day")}
          </dd>
        </div>{/if}
      {#if opening.finish}<div>
          <dt class="text-label text-muted">Days to finish</dt>
          <dd class="m-0 mt-1 text-stat leading-tight font-bold text-ink tabular-nums">{plural(opening.finish.median, "day")}</dd>
          <dd class="m-0 mt-0.5 text-label text-muted">
            Median across {plural(opening.finish.count, "bag")}, average {plural(opening.finish.average, "day")}
          </dd>
        </div>{/if}
    </dl>
  </section>{/if}
  {#if totalBags > 0}<Donut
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
    <h2 id="roasters-title" class="m-0 text-section">Roasters</h2>
    {#if roasterCount > 0}<span class="muted text-label">{plural(roasterCount, "roaster")}</span>{/if}
  </div>
  <RoasterChart bars={roasters} threshold={roasterCutoff} />
</section>

<section id="coffees" tabindex="-1" class={section} aria-labelledby="coffees-title">
  <div class={sectionHead}>
    <h2 id="coffees-title" class="m-0 text-section">Coffees</h2>
  </div>
  <div class="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-6">
    {#each shownCards as card, i}
      <StatBarCard class={`${span(i)} ${"donut" in card ? "self-stretch" : ""}`} title={card.title} unit={[...card.unit]} items={card.items} donut={"donut" in card ? card.donut : undefined} bagTotal={"bagTotal" in card ? card.bagTotal : undefined} note={"note" in card ? card.note : undefined} />
    {/each}
  </div>
</section>

{#if hasFlavors}<section id="flavors" tabindex="-1" class={section} aria-labelledby="flavors-title">
  <div class={sectionHead}>
    <h2 id="flavors-title" class="m-0 text-section">Flavors</h2>
    <span class="muted text-label">{plural(stats.families.reduce((n, f) => n + f.notes.length, 0) + stats.unclassifiedNotes.length, "tasting note")}</span>
  </div>
  {#if families.length > 0}
  <div class="mb-4 rounded-md border border-line bg-surface px-5 py-4 font-ui">
    <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="panel-heading">Flavor families</h3>
      <span class="muted text-label">Bags with at least one note in each family</span>
    </div>
    <div class="-mx-1.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-y-[0.2rem]">
      {#each families as f}<a
          href={historyHref({ family: f.family })}
          class={`group tone-${FAMILY_TONE[f.family]} col-span-2 grid grid-cols-subgrid items-center gap-x-3 rounded-md px-1.5 py-[0.32rem] text-ui text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11`}
        >
          <span class="justify-self-start chip decoration-1 underline-offset-[0.2em] group-hover:underline group-focus-visible:underline">{FAMILY_LABEL[f.family]}</span>
          <span class="flex items-center gap-2.5">
            <span
              class="h-[0.8rem] min-w-[4px] rounded-r-[4px]"
              style={`width: ${(f.bags / maxFamily) * 100}%; background: var(--tone-bar)`}
            ></span>
            <span class="inline-flex shrink-0 items-center gap-1 text-label tabular-nums text-muted">
              <span>{f.bags}</span>
              <span
                aria-hidden="true"
                class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
                ><Icon name="caret-right" size={12} /></span
              >
            </span>
          </span>
        </a>{/each}
    </div>
  </div>

  <h3 class="mt-6 mb-1 text-panel font-semibold">Tasting notes by family</h3>
  <p class="muted mt-0 mb-3 font-ui text-label">Bags with each note.</p>
  {/if}
  <div class="columns-[18rem] gap-4">
    {#each families as f}
      <section class={`tone-${FAMILY_TONE[f.family]} mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui`}>
        <div class="mb-2.5 flex items-baseline justify-between gap-2">
          <h4 class="m-0 text-body font-semibold">{FAMILY_LABEL[f.family]}</h4>
          <span class="muted text-label tabular-nums">{plural(f.notes.length, "note")}</span>
        </div>
        <div class="chips">
          {#each f.top as n}<a
              href={historyHref({ note: n.id })}
              class="chip no-underline transition-colors duration-100 motion-reduce:transition-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-11"
            >
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </a>{/each}
        </div>
        {#if f.rest.length > 0}<details class="group mt-2.5">
            <summary class="muted inline-flex cursor-pointer items-center text-label hover:text-ink pointer-coarse:min-h-11">
              <span class="group-open:hidden">{`Show ${f.rest.length} more`}</span>
              <span class="hidden group-open:inline">{`Hide ${f.rest.length} more`}</span>
            </summary>
            <div class="chips mt-2">
              {#each f.rest as n}<a
                  href={historyHref({ note: n.id })}
                  class="chip no-underline transition-colors duration-100 motion-reduce:transition-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-11"
                >
                  {n.name}
                  <span class="tabular-nums">{n.bags}</span>
                </a>{/each}
            </div>
          </details>{/if}
      </section>{/each}
    {#if stats.unclassifiedNotes.length > 0}<section class="mb-4 break-inside-avoid rounded-md border border-line bg-surface px-4 py-3.5 font-ui">
        <div class="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          {#if families.length === 0}<h3 class="m-0 text-body font-semibold">Unassigned</h3>{:else}<h4 class="m-0 text-body font-semibold">Unassigned</h4>{/if}
          <span class="flex items-baseline gap-2.5 text-label">
            <span class="muted tabular-nums">{plural(stats.unclassifiedNotes.length, "note")}</span>
            <a href={route("/settings/notes")} class="no-underline hover:underline">Assign in Settings</a>
          </span>
        </div>
        <div class="chips">
          {#each stats.unclassifiedNotes as n}<a
              href={historyHref({ note: n.id })}
              class="chip chip-plain text-muted no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-11"
            >
              {n.name}
              <span class="tabular-nums">{n.bags}</span>
            </a>{/each}
        </div>
      </section>{/if}
  </div>
</section>{/if}

{/if}

{#if spend}<section id="spending" tabindex="-1" class="scroll-mt-4 outline-none">
    <Spend {spend} years={spendYears} currency={data.settings.currency} />
  </section>{/if}
