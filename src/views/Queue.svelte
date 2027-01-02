<script lang="ts">
  import type { Snippet } from "svelte";
  import { route } from "../lib/client";
  import BagList from "../components/bags/BagList.svelte";
  import RestLegend from "../components/bags/RestLegend.svelte";
  import Sunset from "../components/pictures/Sunset.svelte";
  import UpNext from "../components/bags/UpNext.svelte";
  import { compareQueue, compareSealedByReadiness, nextToOpen } from "../lib/rest-ui";
  import { formatGrams, formatRunway, formatWeight, plural } from "../lib/ui";
  import { queueViews as views } from "../lib/motion";
  import type { loadQueue } from "./Queue";
  type QueueView = (typeof views)[number];
  let { data, search, children }: { data: Awaited<ReturnType<typeof loadQueue>>; search: string; children?: Snippet } = $props();
  const { settings, grams, weeks: runway } = $derived(data);
  const onHand = $derived([...data.onHand].sort(compareQueue));
  const next = $derived(settings.up_next_enabled ? nextToOpen(onHand) : null);
  const sealedBags = $derived(onHand.filter((b) => b.state === "sealed").sort(compareSealedByReadiness));

  const viewParam = $derived(new URLSearchParams(search).get("view"));
  const view: QueueView = $derived(views.find((v) => v === viewParam) ?? "all");
  const bags = $derived(
    view === "all" ? onHand : view === "sealed" ? sealedBags : onHand.filter((b) => b.state === view),
  );
  const frozenAt = $derived(view === "all" ? bags.findIndex((b) => b.state === "frozen") : -1);

  const counts: Record<QueueView, number> = $derived({
    all: onHand.length,
    open: onHand.filter((b) => b.state === "open").length,
    sealed: sealedBags.length,
    frozen: onHand.filter((b) => b.state === "frozen").length,
  });
  const pills: { key: QueueView; label: string; href: string }[] = [
    { key: "all", label: "All", href: "/" },
    { key: "open", label: "Open", href: "/?view=open" },
    { key: "sealed", label: "Sealed", href: "/?view=sealed" },
    { key: "frozen", label: "Frozen", href: "/?view=frozen" },
  ];
  const weeks = $derived(runway.toLocaleString("en-US", { maximumFractionDigits: 1 }));
  const tooltip = $derived(
    `${formatGrams(grams)} on hand, ${weeks} ${runway === 1 ? "week" : "weeks"} at ${formatGrams(settings.weekly_grams)}/week`,
  );
</script>

<div class="page-head">
  <h1 class="page-title">Queue</h1>
  {#if onHand.length}<span class="muted text-ui" title={tooltip}>
    {`${plural(onHand.length, "bag")} / ${formatWeight(grams)} / ${formatRunway(runway)}`}
  </span>{/if}
</div>
<p data-up-next-live role="status" aria-live="polite" class="sr-only"></p>
{#if next && view !== "open"}
  <UpNext bag={next} coffeeName={settings.coffee_name_enabled} />
{/if}
{#if onHand.length > 0}<div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <nav data-queue-tabs aria-label="Filter queue" class="flex flex-wrap gap-1 font-ui max-sm:w-full sm:gap-1.5">
      {#each pills as p}<a
          href={route(p.href)}
          aria-current={view === p.key ? "page" : undefined}
          class="inline-flex min-h-[2.1rem] items-center justify-center rounded-md border border-line bg-surface px-1.5 text-ui whitespace-nowrap text-muted max-sm:flex-auto no-underline transition-colors duration-100 motion-reduce:transition-none hover:border-muted hover:text-ink aria-[current=page]:border-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink sm:px-3 pointer-coarse:min-h-11"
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
{#if view === "sealed" && sealedBags.some((b) => b.rest)}<p class="muted mt-0 mb-3 text-label">
    Sorted by readiness: fading and peak bags first, then closest to ready.
  </p>{/if}
{#if bags.length}
  <BagList {bags} menu showAmount roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} coffeeName={settings.coffee_name_enabled} group={frozenAt > 0 ? { at: frozenAt, label: "Frozen" } : undefined} />{:else}{#if onHand.length}<p class="muted my-4">
      No bags in this view. <a href={route("/")}>Show all on hand</a>.
    </p>{:else}<section class="mt-2 grid overflow-hidden rounded-md border border-line bg-surface sm:min-h-[25rem] sm:grid-cols-2">
      <div class="self-center px-5 py-6 sm:p-10">
        <h2 class="m-0 text-section font-bold">{data.isNew ? "Add your first bag" : "No bags on hand"}</h2>
        <p class="muted mt-1.5 mb-5 max-w-[42ch]">{data.isNew ? "Enter its roast date and Off Roast starts counting the days rested." : "Add your next bag with its roast date and Off Roast starts counting the days rested."}</p>
        <a class="btn" href={route("/add")}>Add a bag</a>
        {#if data.isNew}{@render children?.()}{/if}
      </div>
      <div class="h-64 sm:h-auto"><Sunset /></div>
    </section>{/if}{/if}
</div>
