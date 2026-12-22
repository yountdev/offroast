<script lang="ts">
  import type { Bag } from "../../lib/db/bags";
  import { restDaysTitle } from "../../lib/rest-ui";

  interface Props {
    bag: Bag;
  }

  let { bag }: Props = $props();
  const restTitle = $derived(restDaysTitle(bag));
</script>

{#if bag.days_rested === null}<span class="font-ui text-label whitespace-nowrap text-muted">{bag.roast_date ? "Finished" : "No roast date"}</span>{:else}<span
    class="font-ui leading-tight whitespace-nowrap"
    title={restTitle}
  >
    <strong class="text-card leading-none tabular-nums">{bag.days_rested}</strong>
    <span class="text-label text-muted">{bag.days_rested === 1 ? "day" : "days"}</span>
  </span>{/if}
