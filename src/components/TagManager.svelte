<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import type { Options } from "../lib/db/options";
  import { FAMILY_LABEL } from "../lib/ui";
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
      { key: "sources", label: "Sources", table: "sources", filter: "source", rows: o.sources },
      { key: "processing", label: "Processes", table: "tags", filter: "processing", rows: tags("processing") },
      { key: "varietal", label: "Varieties", table: "tags", filter: "varietal", rows: tags("varietal") },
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
      `${row.name} is now ${value ? FAMILY_LABEL[value as Family] : "unassigned"}.`,
    );

  const rowCls =
    "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-[0.9rem] py-[0.7rem] last:border-b-0";
</script>

<div class="mb-[0.9rem] flex gap-[0.4rem] overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Option lists">
  {#each groups as g (g.key)}
    <button
      role="tab"
      aria-selected={g.key === current}
      class="flex-none cursor-pointer rounded-md border border-line bg-surface hover:text-ink px-[0.8rem] py-[0.45rem] font-ui text-muted aria-selected:border-accent aria-selected:font-semibold aria-selected:text-ink"
      onclick={() => {
        current = g.key;
        editing = null;
        query = "";
      }}
    >
      {g.label} <span class="font-normal text-muted">{g.rows.length}</span>
    </button>
  {/each}
</div>

<input class="field mb-[0.9rem] max-w-96" type="search" placeholder={`Search ${group.label.toLowerCase()}`} bind:value={query} />

{#if error}<p class="note note-error mb-3" role="alert">{error}</p>{/if}
{#if notice}<p class="note mb-3" role="status">{notice}</p>{/if}

<ul class="m-0 grid list-none rounded-md border border-line bg-surface p-0 font-ui">
  {#each rows as row (row.id)}
    <li class={rowCls}>
      <div class="flex items-baseline gap-3">
        {#if current === "tasting_note"}
          <span class={`chip tone-${row.family ?? "gray"}`}>{row.name}</span>
        {:else}
          <span class="font-semibold">{row.name}</span>
        {/if}
        {#if group.filter && row.bags}
          <a class="text-[0.85rem]" href={`/all?${group.filter}=${row.id}`}>{row.bags} {row.bags === 1 ? "bag" : "bags"}</a>
        {:else}
          <span class="muted text-[0.85rem]">{row.bags ? `${row.bags} bags` : "unused"}</span>
        {/if}
      </div>
      <div class="flex flex-wrap gap-[0.35rem]">
        {#if current === "tasting_note"}
          <select
            class="field field-small"
            aria-label={`Flavor family for ${row.name}`}
            value={row.family ?? ""}
            disabled={busy}
            onchange={(e) => setFamily(row, e.currentTarget.value)}
          >
            <option value="">No family</option>
            {#each FAMILIES as f (f)}<option value={f}>{FAMILY_LABEL[f]}</option>{/each}
          </select>
        {/if}
        <button class="btn btn-small btn-quiet" onclick={() => open(row, "rename")}>Rename</button>
        <button class="btn btn-small btn-quiet" onclick={() => open(row, "merge")}>Merge</button>
        {#if row.bags === 0}
          <button class="btn btn-small btn-danger" disabled={busy} onclick={() => remove(row)}>Delete</button>
        {/if}
      </div>
      {#if editing === row.id && mode === "rename"}
        <form
          class="flex w-full flex-wrap gap-[0.4rem]"
          onsubmit={(e) => {
            e.preventDefault();
            rename(row);
          }}
        >
          <input class="field flex-[1_1_12rem]" bind:value={draft} aria-label={`New name for ${row.name}`} />
          <button class="btn btn-small" disabled={busy || !draft.trim()}>Save</button>
          <button type="button" class="btn btn-small btn-quiet" onclick={() => (editing = null)}>Cancel</button>
        </form>
      {:else if editing === row.id && mode === "merge"}
        <form
          class="flex w-full flex-wrap gap-[0.4rem]"
          onsubmit={(e) => {
            e.preventDefault();
            merge(row);
          }}
        >
          <select class="field flex-[1_1_12rem]" bind:value={mergeInto} aria-label={`Merge ${row.name} into`}>
            <option value={null}>Merge into…</option>
            {#each group.rows.filter((r) => r.id !== row.id) as r (r.id)}
              <option value={r.id}>{r.name}</option>
            {/each}
          </select>
          <button class="btn btn-small" disabled={busy || mergeInto === null}>Merge</button>
          <button type="button" class="btn btn-small btn-quiet" onclick={() => (editing = null)}>Cancel</button>
          <p class="muted m-0 w-full text-[0.85rem]">
            Bags tagged {row.name} move to the one you pick, and {row.name} is removed.
          </p>
        </form>
      {/if}
    </li>
  {:else}
    <li class={`${rowCls} muted`}>Nothing matches.</li>
  {/each}
</ul>
