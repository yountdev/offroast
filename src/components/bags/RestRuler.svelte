<script lang="ts">
  import type { Bag } from "../../lib/db/bags";
  import { rulerView } from "../../lib/rest-ui";

  interface Props {
    bag: Bag;
  }

  let { bag }: Props = $props();
  const view = $derived(rulerView(bag));
</script>

{#if view}<div data-rest-ruler class="grid gap-1" title={view.label}>
    <div class="relative h-1.5" role="img" aria-label={view.label}>
      <div class="absolute inset-0 overflow-hidden rounded-sm border border-rest-border bg-rest-track">
        <div class="absolute inset-y-0 bg-rest-ready" style={view.readyStyle}></div>
        <div class="absolute inset-y-0 bg-rest-peak" style={view.peakStyle}></div>
        {#if view.fading}
          <div class="absolute inset-y-0 right-0 bg-danger/25" style={`left:${view.peakEndLeft}%`}></div>{/if}
      </div>
      <div
        class={`absolute -inset-y-[2px] rounded-[1px] ring-1 ring-surface ${view.paused ? "w-1 border border-muted bg-surface" : "w-0.5 bg-ink"}`}
        style={`left:calc(${view.pct(bag.days_rested ?? 0)}% - ${view.paused ? "2px" : "1px"})`}
      ></div>
    </div>
    <span
      class={`font-ui text-[0.82rem] leading-tight text-balance ${view.urgency === "fading" ? "font-semibold text-danger" : view.urgency === "peak" ? "font-semibold text-accent" : "text-muted"}`}
    >
      {view.line}
    </span>
  </div>{/if}
