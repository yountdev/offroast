<script lang="ts">
  import { route } from "../lib/client";
  import BagList from "../components/bags/BagList.svelte";
  import RestLegend from "../components/bags/RestLegend.svelte";
  import RestToggle from "../components/bags/RestToggle.svelte";
  import UpNext from "../components/bags/UpNext.svelte";
  import { compareQueue, compareSealedByReadiness, nextMostRested, nextToOpen } from "../lib/rest-ui";
  import { formatGrams, formatRunway, formatWeight, plural } from "../lib/ui";
  import type { loadQueue } from "./Queue";
  export let data: Awaited<ReturnType<typeof loadQueue>>;
  const { settings, grams, weeks: runway } = data;
  const onHand = data.onHand.sort(compareQueue);
  const next = nextToOpen(onHand);
  const fallbackNext = nextMostRested(onHand);
  const dualNext = Boolean(next && fallbackNext && next.id !== fallbackNext.id);
  const sealedBags = onHand.filter((b) => b.state === "sealed").sort(compareSealedByReadiness);
  const readyCount = sealedBags.filter((b) => b.rest && b.rest.stage !== "resting").length;

  export let search: string;
  const viewParam = new URLSearchParams(search).get("view");
  import { queueViews as views } from "../lib/motion";
  type QueueView = (typeof views)[number];
  const view: QueueView = views.find((v) => v === viewParam) ?? "all";
  const bags =
    view === "all" ? onHand : view === "sealed" ? sealedBags : onHand.filter((b) => b.state === view);
  const frozenAt = view === "all" ? bags.findIndex((b) => b.state === "frozen") : -1;

  const counts: Record<QueueView, number> = {
    all: onHand.length,
    open: onHand.filter((b) => b.state === "open").length,
    sealed: sealedBags.length,
    frozen: onHand.filter((b) => b.state === "frozen").length,
  };
  const pills: { key: QueueView; label: string; href: string }[] = [
    { key: "all", label: "All", href: "/" },
    { key: "open", label: "Open", href: "/?view=open" },
    { key: "sealed", label: "Sealed", href: "/?view=sealed" },
    { key: "frozen", label: "Frozen", href: "/?view=frozen" },
  ];
  const weeks = runway.toLocaleString("en-US", { maximumFractionDigits: 1 });
  const tooltip = `${formatGrams(grams)} on hand, ${weeks} ${runway === 1 ? "week" : "weeks"} at ${formatGrams(settings.weekly_grams)}/week`;
</script>

<div class="page-head">
  <h1 class="page-title">Queue</h1>
  <div class="contents sm:flex sm:flex-wrap sm:items-center sm:gap-3">
    <span class="muted text-[0.9rem] max-sm:order-last max-sm:w-full" title={tooltip}>
      {`${plural(onHand.length, "bag")} / ${formatWeight(grams)} / ${formatRunway(runway)}`}
    </span>
    <RestToggle legend={false} />
  </div>
</div>
<p data-up-next-live role="status" aria-live="polite" class="sr-only"></p>
{#if next && view !== "open"}
  {#if dualNext && fallbackNext}
    <UpNext bag={next} slot="rest" readyCount={view === "sealed" ? 0 : readyCount} />
    <UpNext bag={fallbackNext} slot="fallback" />
  {:else}
    <UpNext bag={next} readyCount={view === "sealed" ? 0 : readyCount} />
  {/if}
{/if}
{#if onHand.length > 0}<div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <nav data-queue-tabs aria-label="Filter queue" class="flex gap-1 font-ui max-sm:w-full sm:flex-wrap sm:gap-1.5">
      {#each pills as p}<a
          href={route(p.href)}
          aria-current={view === p.key ? "page" : undefined}
          class="inline-flex min-h-[2.1rem] items-center justify-center rounded-md border border-line bg-surface px-1.5 text-[0.9rem] whitespace-nowrap text-muted max-sm:flex-auto no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink sm:px-3 pointer-coarse:min-h-11"
        >
          <span class="grid">
            {#each [false, true] as ghost}<span
                aria-hidden={ghost || undefined}
                class={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1 sm:gap-1.5 ${ghost ? "invisible font-semibold" : ""}`}
              >
                <span>{p.label}</span>
                <span class="tabular-nums opacity-80">{counts[p.key]}</span>
              </span>{/each}
          </span>
        </a>{/each}
    </nav>
    <RestLegend />
  </div>{/if}
<div>
{#if view === "sealed" && sealedBags.some((b) => b.rest)}<p data-rest-slot class="muted mt-0 mb-3 text-[0.82rem]">
    Sorted by readiness: fading and peak bags first, then closest to ready.
  </p>{/if}
{#if bags.length}
  <BagList {bags} nextId={next?.id} fallbackNextId={dualNext ? fallbackNext?.id : undefined} menu showAmount roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} group={frozenAt > 0 ? { at: frozenAt, label: "Frozen" } : undefined} />{:else}{#if onHand.length}<p class="muted my-4">
      No bags in this view. <a href={route("/")}>Show all on hand</a>.
    </p>{:else}<p class="muted my-4">
      Nothing in the queue. <a href={route("/add")}>Add a bag</a>.
    </p>{/if}{/if}
</div>
