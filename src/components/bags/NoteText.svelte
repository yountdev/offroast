<script lang="ts">
  import { parseNote, type Block, type Inline } from "../../shared/note-format";

  let { text }: { text: string } = $props();
  const blocks = $derived(parseNote(text));
</script>

<!-- Spaces and line breaks show as typed, so these stay on one line. A note must never go through {@html}. -->
{#snippet inline(parts: Inline[])}{#each parts as part}{#if typeof part === "string"}{part}{:else if part.type === "link"}<a href={part.href} target="_blank" rel="noopener noreferrer nofollow">{@render inline(part.children)}</a>{:else if part.type === "strong"}<strong>{@render inline(part.children)}</strong>{:else}<em>{@render inline(part.children)}</em>{/if}{/each}{/snippet}

{#snippet show(blocks: Block[])}
  {#each blocks as block}
    {#if block.type === "list"}
      <svelte:element this={block.ordered ? "ol" : "ul"} role="list" class="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)] gap-x-2 p-0">
        {#each block.items as item}
          <li class="col-span-2 grid grid-cols-subgrid">
            <span class="text-right text-muted" aria-hidden={!block.ordered || undefined}>{item.marker}</span>
            <div>{@render show(item.blocks)}</div>
          </li>
        {/each}
      </svelte:element>
    {:else}
      <p class={["m-0 whitespace-pre-wrap", block.type === "heading" && "font-semibold"]}>{@render inline(block.children)}</p>
    {/if}
  {/each}
{/snippet}

<div data-note-text class="mt-0.5 max-w-[70ch] text-body [overflow-wrap:anywhere] text-ink">{@render show(blocks)}</div>
