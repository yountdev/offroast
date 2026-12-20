<script lang="ts">
  import { bagTitle } from "../../shared/bag-title";
  import RestTimeline from "../bags/RestTimeline.svelte";
  import type { HelpSample } from "./example";

  let { name, sample }: { name: string; sample: HelpSample } = $props();
  const bag = $derived(name === "bar" ? sample.timeline : null);
  const title = $derived(bag ? bagTitle(bag, sample.coffeeName ?? true) : "");
</script>

{#if bag}
  <figure class="help-embed">
    <figcaption>Example from your bags: {title}, {bag.days_rested} {bag.days_rested === 1 ? "day" : "days"} rested. This bar is on each bag’s page.</figcaption>
    <div inert class="rounded-md border border-line bg-surface"><RestTimeline {bag} showLevel /></div>
    <p class="m-0 text-[0.85rem] text-muted"><span class="font-medium text-ink">Light</span> is Ready. <span class="font-medium text-ink">Dark</span> is Peak. The <span class="font-medium text-ink">tick</span> is today.</p>
  </figure>
{/if}
