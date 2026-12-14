<script lang="ts">
  import { route } from "../lib/client";
  import BagList from "../components/bags/BagList.svelte";
  import RestToggle from "../components/bags/RestToggle.svelte";
  import { actionRank, compareSealedByReadiness } from "../lib/rest-ui";
  import { formatGrams, formatRunway, formatWeight, plural } from "../lib/ui";
  import type { loadQueue } from "./Queue";
  export let data: Awaited<ReturnType<typeof loadQueue>>;
  const { all, stats } = data;
  const onHand = all.filter((b) => b.state !== "empty");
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

  const counts: Record<QueueView, number> = {
    all: onHand.length,
    action: actionBags.length,
    open: onHand.filter((b) => b.state === "open").length,
    sealed: sealedBags.length,
    frozen: onHand.filter((b) => b.state === "frozen").length,
  };
  const pills: { key: QueueView; label: string; href: string }[] = [
    { key: "all", label: "All", href: "/" },
    ...(actionBags.length > 0 || view === "action" ? [{ key: "action" as const, label: "Action", href: "/?view=action" }] : []),
    { key: "open", label: "Open", href: "/?view=open" },
    { key: "sealed", label: "Sealed", href: "/?view=sealed" },
    { key: "frozen", label: "Frozen", href: "/?view=frozen" },
  ];
  const fadingCount = actionBags.filter((b) => b.rest?.stage === "fading").length;
  const freezeSoonCount = actionBags.filter((b) => b.state === "sealed" && actionRank(b) === 3).length;
  const peakSealedCount = actionBags.filter((b) => b.state === "sealed" && actionRank(b) === 5).length;
  const peakOpenSoonCount = actionBags.filter((b) => b.state === "open" && actionRank(b) === 4).length;
  const summaryParts = [
    fadingCount > 0 ? `${fadingCount} fading` : null,
    freezeSoonCount > 0 ? `${freezeSoonCount} to freeze this week` : null,
    peakOpenSoonCount > 0 ? `${peakOpenSoonCount} peak ending soon` : null,
    peakSealedCount > 0 ? `${peakSealedCount} at peak` : null,
  ].filter(Boolean);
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
        class="inline-flex min-h-[2.1rem] items-center gap-1 rounded-md border border-line bg-surface px-2 text-[0.9rem] text-muted no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink sm:gap-1.5 sm:px-3 pointer-coarse:min-h-11"
      >
        <span>{p.label}</span>
        <span class="tabular-nums opacity-80">{counts[p.key]}</span>
      </a>{/each}
  </nav>{/if}
{#if view === "all" && actionBags.length > 0}<div
    data-rest-slot
    class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-line bg-sunken/60 px-3.5 py-2 font-ui text-[0.9rem]"
  >
    <span class="text-ink">
      <strong class="font-semibold">Up next:</strong>{" "}
      <span class="text-muted">{summaryParts.join(", ")}</span>
    </span>
    <a class="inline-flex items-center font-medium pointer-coarse:min-h-11" href={route("/?view=action")}> View action list </a>
  </div>{/if}
{#if view === "sealed" && sealedBags.some((b) => b.rest)}<p data-rest-slot class="muted mt-0 mb-3 text-[0.82rem]">
    Sorted by readiness: fading and peak bags first, then closest to ready.
  </p>{/if}
{#if view === "action" && actionBags.length > 0}<p class="muted mt-0 mb-3 text-[0.82rem]">
    Bags to finish, open, or freeze, ordered by urgency.
  </p>{/if}
{#if bags.length}
  <BagList {bags} menu showAmount roastLevel={stats.settings.show_roast_level} />{:else}{#if onHand.length}<p class="muted my-4">
      No bags in this view. <a href={route("/")}>Show all on hand</a>.
    </p>{:else}<p class="muted my-4">
      Nothing in the queue. <a href={route("/add")}>Add a bag</a>.
    </p>{/if}{/if}
