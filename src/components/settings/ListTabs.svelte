<script lang="ts">
  import { route } from "../../lib/client";
  import { LIST_PAGES, type ListKey } from "./pages";

  let { list }: { list: ListKey } = $props();
</script>

<nav aria-label="Coffee lists" class="mb-5 flex flex-wrap gap-x-1 border-b border-line font-ui">
  {#each Object.entries(LIST_PAGES) as [key, p] (key)}
    <a href={route(p.href)} aria-current={key === list ? "page" : undefined} class="min-h-11 shrink-0 content-center border-b-2 border-transparent px-2 text-ui whitespace-nowrap text-muted no-underline aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink">{p.label}</a>
  {/each}
</nav>
