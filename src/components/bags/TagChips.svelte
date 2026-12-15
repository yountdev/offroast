<script lang="ts">
  import type { TagRef } from "../../lib/db/bags";
  import { FAMILY_TONE } from "../../lib/ui";

  interface Props {
    children?: import("svelte").Snippet;
    tags: TagRef[];
    colored?: boolean;
  }

  let { children, tags, colored = false }: Props = $props();
  const chipClass = (t: TagRef) => (colored && t.family ? `chip tone-${FAMILY_TONE[t.family]}` : "chip chip-plain");
</script>

{#if tags.length > 0 || children}<span class="chips" data-tag-list>
    {@render children?.()}
    {#each tags as t}<span data-tag-item class={chipClass(t)} title={t.name}>{t.name}</span>{/each}
  </span>{/if}
