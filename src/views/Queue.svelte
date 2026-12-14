<script lang="ts">
  import { route } from "../lib/client";
  import BagList from "../components/bags/BagList.svelte";
  import RestToggle from "../components/bags/RestToggle.svelte";
  import { actionRank, compareQueue, compareSealedByReadiness } from "../lib/rest-ui";
  import { formatGrams, formatRunway, formatWeight, plural } from "../lib/ui";
  import type { loadQueue } from "./Queue";
  export let data: Awaited<ReturnType<typeof loadQueue>>;
  const { all, stats } = data;
  const onHand = all.filter((b) => b.state !== "empty").sort(compareQueue);
  const actionBags = onHand
    .filter((b) => actionRank(b) !== null)
    .sort((a, b) => actionRank(a)! - actionRank(b)! || (b.days_rested ?? -1) - (a.days_rested ?? -1));
  const sealedBags = onHand.filter((b) => b.state === "sealed").sort(compareSealedByReadiness);

  export let search: string;
  const viewParam = new URLSearchParams(search).get("view");
  const views = ["all", "action", "open", "sealed", "frozen"] as const;
  type QueueView = (typeof views)[number];
  const view: QueueView = views.find((v) => v === viewParam) ?? "all";
  const bags =
    view === "all" ? onHand : view === "action" ? actionBags : view === "sealed" ? sealedBags : onHand.filter((b) => b.state === view);
  const frozenAt = view === "all" ? bags.findIndex((b) => b.state === "frozen") : -1;

  const counts: Record<QueueView, number> = {
    all: onHand.length,
    action: actionBags.length,
    open: onHand.filter((b) => b.state === "open").length,
    sealed: sealedBags.length,
    frozen: onHand.filter((b) => b.state === "frozen").length,
  };
  const pills: { key: QueueView; label: string; href: string }[] = [
    { key: "all", label: "All", href: "/" },
    ...(actionBags.length > 0 || view === "action" ? [{ key: "action" as const, label: "Up next", href: "/?view=action" }] : []),
    { key: "open", label: "Open", href: "/?view=open" },
    { key: "sealed", label: "Sealed", href: "/?view=sealed" },
    { key: "frozen", label: "Frozen", href: "/?view=frozen" },
  ];
  const REASON: Record<number, string> = {
    1: "fading, finish soon",
    2: "fading, open soon",
    3: "freeze or open this week",
    4: "peak ending soon",
    5: "at peak",
  };
  const upNext = actionBags.slice(0, actionBags.length > 3 ? 2 : 3);
  const weeks = stats.runway_weeks.toLocaleString("en-US", { maximumFractionDigits: 1 });
  const tooltip = `${formatGrams(stats.grams_on_hand)} on hand, ${weeks} ${stats.runway_weeks === 1 ? "week" : "weeks"} at ${formatGrams(stats.weekly_grams)}/week`;
</script>

<div class="page-head">
  <h1 class="page-title">Queue</h1>
  <div class="contents sm:flex sm:flex-wrap sm:items-center sm:gap-3">
    <span class="muted text-[0.9rem] max-sm:order-last max-sm:w-full" title={tooltip}>
      {`${plural(onHand.length, "bag")} / ${formatWeight(stats.grams_on_hand)} / ${formatRunway(stats.runway_weeks)}`}
    </span>
    <RestToggle />
  </div>
</div>
{#if onHand.length > 0}<nav aria-label="Filter queue" class="mb-4 flex flex-wrap gap-1 font-ui sm:gap-1.5">
    {#each pills as p}<a
        href={route(p.href)}
        aria-current={view === p.key ? "page" : undefined}
        class="inline-flex min-h-[2.1rem] items-center justify-center gap-1 rounded-md border border-line bg-surface px-1.5 text-[0.9rem] whitespace-nowrap text-muted max-sm:grow max-sm:basis-[calc(33.333%-0.25rem)] no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink sm:gap-1.5 sm:px-3 pointer-coarse:min-h-11"
      >
        <span>{p.label}</span>
        <span class="tabular-nums opacity-80">{counts[p.key]}</span>
      </a>{/each}
  </nav>{/if}
{#if view === "all" && actionBags.length > 0}<p
    data-rest-slot
    class="mt-0 mb-4 rounded-md border border-line bg-sunken/60 px-3.5 py-2 font-ui text-[0.9rem] text-muted"
  >
    <strong class="font-semibold text-ink">Up next:</strong>
    {#each upNext as b, i}<a class="font-medium" href={route(`/bags/${b.id}`)}>{b.name}</a>
      ({REASON[actionRank(b) ?? 0]}){i < upNext.length - 1 ? ", " : ""}{/each}{#if actionBags.length > upNext.length},
      <a class="font-medium whitespace-nowrap" href={route("/?view=action")}
        >and {actionBags.length - upNext.length} more</a
      >{/if}
  </p>{/if}
{#if view === "sealed" && sealedBags.some((b) => b.rest)}<p data-rest-slot class="muted mt-0 mb-3 text-[0.82rem]">
    Sorted by readiness: fading and peak bags first, then closest to ready.
  </p>{/if}
{#if view === "action" && actionBags.length > 0}<p class="muted mt-0 mb-3 text-[0.82rem]">
    Bags to finish, open, or freeze, ordered by urgency.
  </p>{/if}
{#if bags.length}
  <BagList {bags} menu showAmount roastLevel={stats.settings.show_roast_level} agtron={stats.settings.agtron_enabled} group={frozenAt > 0 ? { at: frozenAt, label: "Frozen" } : undefined} />{:else}{#if onHand.length}<p class="muted my-4">
      No bags in this view. <a href={route("/")}>Show all on hand</a>.
    </p>{:else}<p class="muted my-4">
      Nothing in the queue. <a href={route("/add")}>Add a bag</a>.
    </p>{/if}{/if}
