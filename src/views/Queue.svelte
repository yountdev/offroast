<script lang="ts">
  import { route } from "../lib/client";
  import BagList from "../components/bags/BagList.svelte";
  import RestToggle from "../components/bags/RestToggle.svelte";
  import { actionRank, compareQueue, compareSealedByReadiness, nextToOpen } from "../lib/rest-ui";
  import { formatGrams, formatRunway, formatWeight, plural } from "../lib/ui";
  import type { loadQueue } from "./Queue";
  export let data: Awaited<ReturnType<typeof loadQueue>>;
  const { all, stats } = data;
  const onHand = all.filter((b) => b.state !== "empty").sort(compareQueue);
  const actionBags = onHand
    .filter((b) => actionRank(b) !== null)
    .sort((a, b) => actionRank(a)! - actionRank(b)! || (b.days_rested ?? -1) - (a.days_rested ?? -1));
  const next = nextToOpen(onHand);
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
    ...(actionBags.length > 0 || view === "action" ? [{ key: "action" as const, label: "Peak & fading", href: "/?view=action" }] : []),
    { key: "open", label: "Open", href: "/?view=open" },
    { key: "sealed", label: "Sealed", href: "/?view=sealed" },
    { key: "frozen", label: "Frozen", href: "/?view=frozen" },
  ];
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
{#if view === "all" && next}<p class="mt-0 mb-4 rounded-md border border-line bg-sunken/60 px-3.5 py-2 font-ui text-[0.9rem] text-muted">
    <strong class="font-semibold text-ink">Up next:</strong>
    <a class="font-medium" href={route(`/bags/${next.bag.id}`)}
      >{next.bag.name}</a
    >{#if next.bag.roaster}{" "}from {next.bag.roaster.name}{/if}{#if next.reason}<span data-rest-slot>{" "}({next.reason})</span>{/if}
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
