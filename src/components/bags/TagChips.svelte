<script lang="ts">
  import { route } from "../../lib/client";
  import type { TagRef } from "../../lib/db/bags";
  import { FAMILY_TONE } from "../../lib/ui";

  interface Props {
    children?: import("svelte").Snippet;
    tags: TagRef[];
    colored?: boolean;
    filterKey?: "processing" | "varietal" | "note";
  }

  let { children, tags, colored = false, filterKey }: Props = $props();
  const isToned = (t: TagRef) => colored && Boolean(t.family);
  const chipClass = (t: TagRef) => (colored && t.family ? `chip tone-${FAMILY_TONE[t.family]}` : "chip chip-plain");
</script>

{#if tags.length > 0 || children}<span class="chips" data-tag-list>
    {@render children?.()}
    {#each tags as t}{#if filterKey}<a
          data-tag-item
          class={`${chipClass(t)} no-underline ${isToned(t) ? "hover:underline" : "hover:border-muted hover:text-ink"}`}
          href={route(`/all?${filterKey}=${t.id}`)}
          title={t.name}
        >
          {t.name}
        </a>{:else}<span data-tag-item class={chipClass(t)}>{t.name}</span>{/if}{/each}
  </span>{/if}
