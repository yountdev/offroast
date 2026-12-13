<script lang="ts">
  import type { Bag } from "../../lib/db/bags";
  import { plural } from "../../lib/ui";

  interface Props {
    bag: Bag;
  }

  let { bag }: Props = $props();
  const restTitle = $derived(bag.days_frozen > 0 ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen` : undefined);
</script>

{#if bag.days_rested === null}<span class="font-ui text-[0.85rem] whitespace-nowrap text-muted">No roast date</span>{:else}<span
    class="font-ui leading-tight whitespace-nowrap"
    title={restTitle}
  >
    <strong class="text-[1.15rem] leading-none tabular-nums">{bag.days_rested}</strong>
    <span class="text-[0.85rem] text-muted">{bag.days_rested === 1 ? "day" : "days"}</span>
  </span>{/if}
