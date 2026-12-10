<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import type { Options } from "../lib/db/options";
  import { FAMILIES, type Family } from "../shared/schemas";

  type Table = "roasters" | "origins" | "sources" | "tags";
  interface Row {
    id: number;
    name: string;
    bags: number;
    family?: Family | null;
  }
  interface Group {
    key: string;
    label: string;
    table: Table;
    filter: string | null;
    rows: Row[];
  }

  let { options }: { options: Options } = $props();

  const build = (o: Options): Group[] => {
    const tags = (kind: string) => o.tags.filter((t) => t.kind === kind);
    return [
      { key: "roasters", label: "Roasters", table: "roasters", filter: "roaster", rows: o.roasters },
      { key: "origins", label: "Origins", table: "origins", filter: "origin", rows: o.origins },
      { key: "sources", label: "Sources", table: "sources", filter: null, rows: o.sources },
      { key: "processing", label: "Processing", table: "tags", filter: "processing", rows: tags("processing") },
      { key: "varietal", label: "Varietals", table: "tags", filter: "varietal", rows: tags("varietal") },
      { key: "tasting_note", label: "Tasting notes", table: "tags", filter: "note", rows: tags("tasting_note") },
    ];
  };

  let groups = $state(untrack(() => build(options)));
  let current = $state("tasting_note");
  let query = $state("");
  let editing = $state<number | null>(null);
  let mode = $state<"rename" | "merge" | null>(null);
  let draft = $state("");
  let mergeInto = $state<number | null>(null);
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");

  const group = $derived(groups.find((g) => g.key === current)!);
  const rows = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? group.rows.filter((r) => r.name.toLocaleLowerCase().includes(q)) : group.rows;
  });

  async function refresh() {
    const { data, error: err } = await actions.options.list();
    if (err) throw new Error(err.message);
    groups = build(data);
  }

  async function run(work: () => Promise<{ error?: { message: string } }>, done: string) {
    busy = true;
    error = "";
    notice = "";
    try {
      const result = await work();
      if (result.error) throw new Error(result.error.message);
      await refresh();
      editing = null;
      mode = null;
      notice = done;
    } catch (err) {
      error = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      busy = false;
    }
  }

  function open(row: Row, next: "rename" | "merge") {
    editing = row.id;
    mode = next;
    draft = row.name;
    mergeInto = null;
    error = "";
  }

  const rename = (row: Row) =>
    run(() => actions.options.update({ table: group.table, id: row.id, name: draft.trim() }), `Renamed to ${draft.trim()}.`);

  const merge = (row: Row) => {
    const target = group.rows.find((r) => r.id === mergeInto);
    if (!target) return void (error = "Pick what to merge into.");
    return run(
      () => actions.options.merge({ table: group.table, id: row.id, into: target.id }),
      `Merged ${row.name} into ${target.name}.`,
    );
  };

  const remove = (row: Row) =>
    run(() => actions.options.delete({ table: group.table, id: row.id }), `Deleted ${row.name}.`);

  const setFamily = (row: Row, value: string) =>
    run(
      () => actions.options.update({ table: "tags", id: row.id, family: (value || null) as Family | null }),
      `${row.name} is now ${value || "uncolored"}.`,
    );
</script>

<div class="tabs" role="tablist" aria-label="Option lists">
  {#each groups as g (g.key)}
    <button
      role="tab"
      aria-selected={g.key === current}
      class:on={g.key === current}
      onclick={() => {
        current = g.key;
        editing = null;
        query = "";
      }}
    >
      {g.label} <span class="n">{g.rows.length}</span>
    </button>
  {/each}
</div>

<input class="field search" type="search" placeholder={`Search ${group.label.toLowerCase()}`} bind:value={query} />

{#if error}<p class="note error" role="alert">{error}</p>{/if}
{#if notice}<p class="note" role="status">{notice}</p>{/if}

<ul class="rows">
  {#each rows as row (row.id)}
    <li>
      <div class="main">
        {#if current === "tasting_note"}
          <span class={`chip tone-${row.family ?? "gray"}`}>{row.name}</span>
        {:else}
          <span class="name">{row.name}</span>
        {/if}
        {#if group.filter && row.bags}
          <a class="count" href={`/all?${group.filter}=${row.id}`}>{row.bags} {row.bags === 1 ? "bag" : "bags"}</a>
        {:else}
          <span class="count muted">{row.bags ? `${row.bags} bags` : "unused"}</span>
        {/if}
      </div>
      <div class="tools">
        {#if current === "tasting_note"}
          <select
            class="field small"
            aria-label={`Flavor family for ${row.name}`}
            value={row.family ?? ""}
            disabled={busy}
            onchange={(e) => setFamily(row, e.currentTarget.value)}
          >
            <option value="">No family</option>
            {#each FAMILIES as f (f)}<option value={f}>{f}</option>{/each}
          </select>
        {/if}
        <button class="btn small quiet" onclick={() => open(row, "rename")}>Rename</button>
        <button class="btn small quiet" onclick={() => open(row, "merge")}>Merge</button>
        {#if row.bags === 0}
          <button class="btn small danger" disabled={busy} onclick={() => remove(row)}>Delete</button>
        {/if}
      </div>
      {#if editing === row.id && mode === "rename"}
        <form
          class="edit"
          onsubmit={(e) => {
            e.preventDefault();
            rename(row);
          }}
        >
          <input class="field" bind:value={draft} aria-label={`New name for ${row.name}`} />
          <button class="btn small" disabled={busy || !draft.trim()}>Save</button>
          <button type="button" class="btn small quiet" onclick={() => (editing = null)}>Cancel</button>
        </form>
      {:else if editing === row.id && mode === "merge"}
        <form
          class="edit"
          onsubmit={(e) => {
            e.preventDefault();
            merge(row);
          }}
        >
          <select class="field" bind:value={mergeInto} aria-label={`Merge ${row.name} into`}>
            <option value={null}>Merge into…</option>
            {#each group.rows.filter((r) => r.id !== row.id) as r (r.id)}
              <option value={r.id}>{r.name}</option>
            {/each}
          </select>
          <button class="btn small" disabled={busy || mergeInto === null}>Merge</button>
          <button type="button" class="btn small quiet" onclick={() => (editing = null)}>Cancel</button>
          <p class="muted hint">
            Bags tagged {row.name} move to the one you pick, and {row.name} is removed.
          </p>
        </form>
      {/if}
    </li>
  {:else}
    <li class="muted">Nothing matches.</li>
  {/each}
</ul>

<style>
  .tabs {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    margin-bottom: 0.9rem;
    scrollbar-width: none;
  }
  .tabs button {
    flex: none;
    padding: 0.45rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-family: var(--font-ui);
    cursor: pointer;
  }
  .tabs button.on {
    border-color: var(--accent);
    color: var(--ink);
    font-weight: 600;
  }
  .n {
    color: var(--muted);
    font-weight: 400;
  }
  .search {
    max-width: 24rem;
    margin-bottom: 0.9rem;
  }
  .note {
    margin-bottom: 0.75rem;
  }
  .rows {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: 1rem;
    background: var(--surface);
    font-family: var(--font-ui);
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.7rem 0.9rem;
    border-bottom: 1px solid var(--line);
  }
  li:last-child {
    border-bottom: 0;
  }
  .main {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
  }
  .name {
    font-weight: 600;
  }
  .count {
    font-size: 0.85rem;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .field.small {
    width: auto;
    min-height: 2.1rem;
    border-radius: 0.6rem;
    font-size: 0.88rem;
    text-transform: capitalize;
  }
  .edit {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    width: 100%;
  }
  .edit .field {
    flex: 1 1 12rem;
  }
  .hint {
    width: 100%;
    margin: 0;
    font-size: 0.85rem;
  }
</style>
