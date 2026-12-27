<script lang="ts">
  import { route } from "../../lib/client";
  import type { Bag } from "../../lib/db/bags";
  import { approxMark, approxRange, rulerView } from "../../lib/rest-ui";
  import RestBar from "./RestBar.svelte";

  interface Props {
    bag: Bag;
    showLevel?: boolean;
  }

  let { bag, showLevel = true }: Props = $props();
  const view = $derived(rulerView(bag, showLevel));
  const w = $derived(view?.status.window);
  const sourceHref = $derived(w?.source === "roaster" ? "/settings/roasters" : w?.source === "level" ? "/settings/rest" : null);
  const marks = $derived(
    view && w
      ? [
          { label: "Ready", swatch: "bg-rest-ready", span: approxMark(w.ready) },
          { label: "Peak", swatch: "bg-rest-peak", span: approxRange(w.peak_start, w.peak_end) },
        ]
      : [],
  );
</script>

{#if view && w}<div data-rest-timeline class="grid gap-2 border-t border-line px-5 py-4 font-ui">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <span
        class={`text-ui ${view.urgency === "fading" ? "font-semibold text-danger" : view.urgency === "peak" ? "font-semibold text-accent" : "text-ink"}`}
      >
        {view.line}
      </span>
      {#if sourceHref}<a class="inline-flex items-center text-label text-muted pointer-coarse:min-h-11" href={route(sourceHref)}>
          {view.source}
        </a>{:else}<span class="text-label text-muted">{view.source}</span>{/if}
    </div>
    <RestBar {view} daysRested={bag.days_rested} size="expanded" class="mt-1" />
    <dl class="m-0 flex flex-wrap gap-x-10 gap-y-3 text-label">
      {#each marks as m}<div class="grid content-start gap-0.5">
          <dt class="flex items-center gap-1.5 text-muted">
            <span class={`inline-block size-1.5 shrink-0 rounded-[1px] ${m.swatch}`} aria-hidden="true"></span>
            {m.label}
          </dt>
          <dd class="m-0 tabular-nums text-ink">{m.span} <span class="text-muted">after roast</span></dd>
        </div>{/each}
    </dl>
  </div>{/if}
