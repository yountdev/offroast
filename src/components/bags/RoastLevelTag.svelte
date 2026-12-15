<script lang="ts">
  import { ROAST_LEVEL_LABEL, ROAST_LEVEL_SHORT, type RoastLevel } from "../../shared/rest-window";

  interface Props {
    level: RoastLevel | null;
    agtron?: number | null;
  }

  let { level, agtron = null }: Props = $props();
  const full = $derived(level ? `${ROAST_LEVEL_LABEL[level]} roast${agtron !== null ? `, Agtron ${agtron}` : ""}` : "");
</script>

{#if level}<abbr class="tag-mini" title={full}>
    <span aria-hidden="true">{ROAST_LEVEL_SHORT[level]}</span>
    <span class="sr-only">{full}</span>
  </abbr>{:else if agtron !== null}<span class="tag-mini tabular-nums">Agtron {agtron}</span>{/if}
