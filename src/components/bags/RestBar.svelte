<script lang="ts">
  import type { RulerView } from "../../lib/rest-ui";

  interface Props {
    view: RulerView;
    daysRested: number | null;
    size: "compact" | "expanded";
    label?: string;
    class?: string;
  }

  let { view, daysRested, size, label, class: className }: Props = $props();

  const trackHeight = $derived(size === "compact" ? "h-1.5" : "h-2");
  const needleInset = $derived(size === "compact" ? "-inset-y-[2px]" : "-inset-y-1");
  const hasLabel = $derived(Boolean(label));
</script>

<div
  class={`relative ${trackHeight}${className ? ` ${className}` : ""}`}
  role={hasLabel ? "img" : undefined}
  aria-label={hasLabel ? label : undefined}
  aria-hidden={hasLabel ? undefined : "true"}
>
  <div class="absolute inset-0 overflow-hidden rounded border border-rest-border bg-rest-track">
    <div class="absolute inset-y-0 bg-rest-ready" style={view.readyStyle}></div>
    <div class="absolute inset-y-0 bg-rest-peak" style={view.peakStyle}></div>
    {#if view.fading}
      <div class="absolute inset-y-0 right-0 bg-danger/25" style={`left:${view.peakEndLeft}%`}></div>{/if}
  </div>
  <div
    class={`absolute ${needleInset} rounded-[1px] ring-1 ring-surface ${view.paused ? "w-1 border border-muted bg-surface" : "w-0.5 bg-ink"}`}
    style={`left:calc(${view.pct(daysRested ?? 0)}% - ${view.paused ? "2px" : "1px"})`}
  ></div>
</div>
