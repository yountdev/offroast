<script lang="ts">
  import type MiniSearchType from "minisearch";
  import { route } from "../../lib/client";
  import { helpFeedbackUrl } from "../../lib/feedback";
  import LiveStatus from "../LiveStatus.svelte";
  import SearchField from "../SearchField.svelte";

  let { query = $bindable("") }: { query?: string } = $props();
  let root: HTMLElement;

  let index = $state<MiniSearchType | null>(null);
  let loading: Promise<void> | null = null;

  const snippet = (text: string) => (text.length > 120 ? `${text.slice(0, 117).trimEnd()}...` : text);

  function load() {
    loading ??= import("./search").then(({ createHelpIndex }) => {
      index = createHelpIndex();
    });
    return loading;
  }

  const results = $derived(index && query.trim() ? index.search(query.trim()).slice(0, 5) : []);
  const searching = $derived(query.trim().length > 0);

  function handleKeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !searching) return;
    const input = root.querySelector<HTMLInputElement>("[data-search-input]");
    const returnFocus = document.activeElement !== input && root.contains(document.activeElement);
    query = "";
    if (returnFocus) input?.focus();
  }

  const statusMessage = $derived.by(() => {
    const q = query.trim();
    if (!q) return "";
    if (index === null) return "Searching…";
    if (results.length === 0) return `No help matches “${q}”.`;
    return `${results.length} ${results.length === 1 ? "result" : "results"}`;
  });
</script>

<svelte:document onpointerdown={(e) => searching && !root.contains(e.target as Node) && (query = "")} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div bind:this={root} class="relative font-ui" role="search" onkeydown={handleKeydown}>
  <label for="help-search" class="sr-only">Search help</label>
  <SearchField
    id="help-search"
    placeholder="Search help"
    autocomplete="off"
    class="max-w-none!"
    bind:value={query}
    onfocus={load}
    oninput={load}
  />
  <LiveStatus message={statusMessage} debounce={250} />
  {#if searching}
    <div data-search-results class="absolute top-full right-0 z-30 mt-2 w-[min(32rem,calc(100vw-2.5rem))] rounded-md border border-line bg-surface p-2 shadow-float">
      {#if index === null}
        <p class="m-0 text-ui text-muted">Searching…</p>
      {:else if results.length === 0}
        <p class="m-0 text-ui text-muted">
          No help matches “{query.trim()}”. Try fewer or different words, or
          <a href={helpFeedbackUrl(`Search for “${query.trim()}”`)} target="_blank" rel="noopener">ask for a topic on GitHub<span class="sr-only"> (opens in a new tab)</span></a>.
        </p>
      {:else}
        <ul class="m-0 list-none divide-y divide-line p-0">
          {#each results as r (r.id + r.slug + r.title)}
            <li>
              <a href={route(`/help/${r.slug}${r.id ? `#${r.id}` : ""}`)} class="group grid gap-0.5 px-4 py-3 no-underline hover:bg-sunken sm:px-5">
                <span class="font-medium text-ink underline decoration-transparent underline-offset-[0.18em] group-hover:decoration-current">{r.title}</span>
                <span class="text-label text-muted">{r.topic}</span>
                <span class="text-ui text-muted">{snippet(r.text)}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>
