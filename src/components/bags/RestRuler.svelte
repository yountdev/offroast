<script lang="ts">
  import type { Bag } from "../../lib/db/bags";
  import { rulerView } from "../../lib/rest-ui";
  import RestBar from "./RestBar.svelte";

  interface Props {
    bag: Bag;
  }

  let { bag }: Props = $props();
  const view = $derived(rulerView(bag));
</script>

{#if view}<div data-rest-ruler class="grid gap-1" title={view.label}>
    <RestBar {view} daysRested={bag.days_rested} size="compact" label={view.label} />
    <span
      class={`font-ui text-label leading-tight text-balance ${view.urgency === "fading" ? "font-semibold text-danger" : view.urgency === "peak" ? "font-semibold text-accent" : "text-muted"}`}
    >
      {view.line}
    </span>
  </div>{/if}
