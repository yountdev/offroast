<script lang="ts">
  import Icon from "./Icon.svelte";

  let { title }: { title: string } = $props();
  const options = [
    { view: "donut", label: "Donut", icon: "chart-donut" },
    { view: "bars", label: "Bars", icon: "chart-bar-horizontal" },
  ] as const;
</script>

<div role="group" aria-label={`${title} chart`} class="-my-1 inline-flex shrink-0 rounded-md border border-field p-0.5">
  {#each options as o}<button
      type="button"
      data-view-btn={o.view}
      aria-pressed={o.view === "donut"}
      title={o.label}
      class="inline-flex size-7 items-center justify-center rounded border-0 bg-transparent p-0 text-muted transition-colors duration-100 motion-reduce:transition-none hover:text-ink aria-pressed:bg-ink aria-pressed:text-surface aria-pressed:hover:text-surface pointer-coarse:size-10"
    >
      <Icon name={o.icon} size={16} /><span class="sr-only">{o.label}</span>
    </button>{/each}
</div>
