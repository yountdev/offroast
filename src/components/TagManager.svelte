<script lang="ts">
  import { actions, demo, route } from "../lib/client";
  import { onMount, tick, untrack } from "svelte";
  import type { Options } from "../lib/db/options";
  import { firstFocusable, focusAfterTick, focusFirstAfterTick, restoreFocus } from "../lib/focus";
  import { fieldErrorAttrs } from "../lib/form-error";
  import { showToast } from "../lib/toast";
  import { FAMILY_LABEL, FAMILY_TONE, plural } from "../lib/ui";
  import { guardUnsavedChanges } from "../lib/unsaved";
  import { FAMILIES, type Family } from "../shared/enums";
  import type { MergeUndo } from "../shared/schemas";
  import DiscardConfirm from "./DiscardConfirm.svelte";
  import Icon from "./Icon.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import SearchField from "./SearchField.svelte";
  import RoasterRestField from "./rest/RoasterRestField.svelte";
  import { LIST_PAGES, type ListKey } from "./settings/pages";

  type Table = "roasters" | "origins" | "tags";
  interface Row {
    id: number;
    name: string;
    bags: number;
    family?: Family | null;
    rest_min_days?: number | null;
  }

  let { options, list, restEnabled = false }: { options: Options; list: ListKey; restEnabled?: boolean } = $props();

  const table: Table = untrack(() => (list === "roasters" || list === "origins" ? list : "tags"));
  const filter = { roasters: "roaster", origins: "origin", processing: "processing", varietal: "varietal", tasting_note: "note" }[
    untrack(() => list)
  ];
  const meta = untrack(() => LIST_PAGES[list]);
  const PLURAL: Record<ListKey, string> = {
    roasters: "roasters",
    origins: "origins",
    processing: "processes",
    varietal: "varieties",
    tasting_note: "tasting notes",
  };
  const count = (n: number) => plural(n, meta.singular, PLURAL[list]);

  const pick = (o: Options): Row[] => (table === "tags" ? o.tags.filter((t) => t.kind === list) : o[table]);

  type PendingDiscard = { kind: "toggle"; row: Row } | { kind: "group"; family: Family | null };

  let all = $state<Row[]>(untrack(() => pick(options)));
  let query = $state("");
  let expanded = $state<number | null>(null);
  let draft = $state("");
  let restDirty = $state(false);
  let restSaving = $state(false);
  let pendingDiscard = $state<PendingDiscard | null>(null);
  // A switch requested mid-save waits for the result instead of asking about a value that is being saved.
  let waiting = $state(false);
  let mergeInto = $state<number | null>(null);
  let confirmMerge = $state(false);
  let confirmDelete = $state<number | null>(null);
  type RowErrorField = "name" | "family" | "merge" | "delete";

  let busy = $state(false);
  let rowError = $state<{ id: number; field: RowErrorField; message: string } | null>(null);
  let toolbarEl = $state<HTMLDivElement>();
  let panelEl = $state<HTMLElement>();
  let emptyEl = $state<HTMLParagraphElement>();
  let saveNameBtn = $state<HTMLButtonElement>();
  let mergeBtn = $state<HTMLButtonElement>();
  let confirmMergeBtn = $state<HTMLButtonElement>();
  let backMergeBtn = $state<HTMLButtonElement>();
  let deleteBtn = $state<HTMLButtonElement>();
  let confirmDeleteBtn = $state<HTMLButtonElement>();
  let keepDeleteBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();

  const q = $derived(query.trim().toLocaleLowerCase());
  const matches = $derived(q ? all.filter((r) => r.name.toLocaleLowerCase().includes(q)) : all);
  // A row with unsaved edits stays listed, so a search can't hide them or their discard prompt.
  const rows: Row[] = $derived(q ? all.filter((r) => matches.includes(r) || (r.id === expanded && hasUnsavedRow)) : all);
  let hasSearched = $state(false);
  $effect(() => {
    if (q) hasSearched = true;
  });
  const filterStatus = $derived.by(() => {
    if (!q) return hasSearched ? count(all.length) : "";
    if (matches.length === 0) return `Nothing matches “${query.trim()}”.`;
    return count(matches.length);
  });
  const GROUP_KEY = demo ? "demo:notes-by-family" : "offroast:notes-by-family";
  let grouped = $state(true);
  onMount(() => {
    try {
      grouped = localStorage.getItem(GROUP_KEY) !== "off";
    } catch {}
  });
  function setGrouped(next: boolean) {
    grouped = next;
    try {
      if (next) localStorage.removeItem(GROUP_KEY);
      else localStorage.setItem(GROUP_KEY, "off");
    } catch {}
  }
  const groups = $derived.by(() => {
    const byFamily = new Map<Family | null, Row[]>();
    for (const row of rows) {
      const key = row.family ?? null;
      let bucket = byFamily.get(key);
      if (!bucket) {
        bucket = [];
        byFamily.set(key, bucket);
      }
      bucket.push(row);
    }
    const result: { family: Family | null; rows: Row[] }[] = [];
    for (const family of [...FAMILIES, null]) {
      const bucket = byFamily.get(family);
      if (bucket) result.push({ family, rows: bucket });
    }
    return result;
  });

  const groupKey = (family: Row["family"]) => family ?? "none";
  type Toggled = Record<string, boolean>;
  let toggled = $state.raw<Toggled>({});
  // Every new search starts with its matches showing.
  let toggledInSearch = $derived.by<Toggled>(() => (void q, {}));
  const rowsById = $derived(new Map(all.map((r) => [r.id, r])));
  const editing = $derived(expanded === null ? undefined : rowsById.get(expanded));
  const mergeTarget = $derived(mergeInto === null ? undefined : rowsById.get(mergeInto));
  const renameDirty = $derived(Boolean(editing && draft.trim() !== editing.name));
  const hasUnsavedRow: boolean = $derived(renameDirty || restDirty);

  $effect(() => {
    const action = pendingDiscard;
    if (!action || restSaving) return;
    if (!hasUnsavedRow) {
      pendingDiscard = null;
      if (waiting) untrack(() => perform(action));
      waiting = false;
    } else if (waiting) {
      waiting = false;
      void focusAfterTick(() => keepEditingBtn);
    }
  });

  function ask(action: PendingDiscard) {
    pendingDiscard = action;
    waiting = restSaving;
    if (!waiting) void focusAfterTick(() => keepEditingBtn);
  }

  function perform(action: PendingDiscard) {
    if (action.kind === "toggle") {
      applyToggle(action.row);
      if (expanded === action.row.id) {
        void focusFirstAfterTick(() => panelEl?.querySelector<HTMLElement>(`#edit-${action.row.id}`));
      } else {
        void restoreFocus(
          () => panelEl?.querySelector<HTMLElement>(`[data-row-toggle="${action.row.id}"]`),
          () =>
            panelEl?.querySelector<HTMLElement>(`#family-${groupKey(action.row.family)} button`) ??
            firstFocusable(toolbarEl) ??
            emptyEl,
        );
      }
    } else {
      applyToggleGroup(action.family);
      void restoreFocus(
        () => panelEl?.querySelector<HTMLElement>(`#family-${groupKey(action.family)} button`),
        () => firstFocusable(toolbarEl) ?? emptyEl,
      );
    }
  }

  $effect(() => guardUnsavedChanges(() => renameDirty));

  function isOpen(family: Family | null) {
    const key = groupKey(family);
    if (editing && groupKey(editing.family) === key) return true;
    return q ? (toggledInSearch[key] ?? true) : (toggled[key] ?? family === null);
  }

  function setOpen(family: Row["family"], open: boolean) {
    const key = groupKey(family);
    if (q) toggledInSearch = { ...toggledInSearch, [key]: open };
    else toggled = { ...toggled, [key]: open };
  }

  function applyToggleGroup(family: Family | null) {
    const open = !isOpen(family);
    if (!open && editing && groupKey(editing.family) === groupKey(family)) {
      reset();
      expanded = null;
      restDirty = false;
    }
    setOpen(family, open);
  }

  function toggleGroup(family: Family | null) {
    const open = !isOpen(family);
    if (!open && editing && groupKey(editing.family) === groupKey(family) && hasUnsavedRow) {
      return ask({ kind: "group", family });
    }
    applyToggleGroup(family);
  }

  const unused = $derived(all.filter((r) => r.bags === 0).length);
  const unassigned = $derived(list === "tasting_note" ? all.filter((r) => !r.family).length : 0);

  async function refresh() {
    const { data, error: err } = await actions.options.list();
    if (err) throw new Error(err.message);
    all = pick(data);
  }

  function reset() {
    mergeInto = null;
    confirmMerge = false;
    confirmDelete = null;
    pendingDiscard = null;
    rowError = null;
  }

  function applyToggle(row: Row) {
    reset();
    if (editing) setOpen(editing.family, true);
    expanded = expanded === row.id ? null : row.id;
    draft = row.name;
    restDirty = false;
  }

  function toggle(row: Row) {
    if (editing && hasUnsavedRow) {
      return ask({ kind: "toggle", row });
    }
    applyToggle(row);
  }

  function confirmDiscard() {
    const action = pendingDiscard;
    if (!action) return;
    pendingDiscard = null;
    perform(action);
  }

  function dismissDiscard() {
    const action = pendingDiscard;
    pendingDiscard = null;
    if (!action) return;
    if (action.kind === "toggle") {
      void restoreFocus(() => panelEl?.querySelector<HTMLElement>(`[data-row-toggle="${action.row.id}"]`));
    } else {
      void restoreFocus(() => panelEl?.querySelector<HTMLElement>(`#family-${groupKey(action.family)} button`));
    }
  }

  async function run<T>(
    row: Row,
    field: RowErrorField,
    work: () => Promise<{ data?: T; error?: { message: string } }>,
    done: string,
    undo?: (data: T) => () => void,
    collapse = false,
  ) {
    if (busy) return;
    busy = true;
    rowError = null;
    try {
      const result = await work();
      if (result.error) throw new Error(result.error.message);
      await refresh();
      reset();
      if (collapse && expanded === row.id) {
        expanded = null;
      } else if (expanded !== null && !editing) {
        setOpen(row.family, true);
        expanded = null;
      }
      const onUndo = undo && result.data !== undefined ? undo(result.data) : undefined;
      showToast(done, onUndo ? { action: { label: "Undo", onClick: onUndo }, duration: 10_000 } : {});
    } catch (err) {
      rowError = { id: row.id, field, message: err instanceof Error ? err.message : "Something went wrong." };
    } finally {
      busy = false;
    }
  }

  function undoMerge(undo: MergeUndo) {
    return async () => {
      const { error: err } = await actions.options.undoMerge(undo);
      if (err) return void showToast(err.message, { error: true });
      try {
        await refresh();
      } catch {
        // the restore worked; the list catches up on reload
      }
      showToast(`Restored ${undo.from.name}.`);
    };
  }

  function undoFamily(row: Row, previousFamily: Family | null) {
    return async () => {
      const { error: err } = await actions.options.update({ table: "tags", id: row.id, family: previousFamily });
      if (err) return void showToast(err.message, { error: true });
      try {
        await refresh();
      } catch {
        // the restore worked; the list catches up on reload
      }
      showToast(`${row.name} is now ${previousFamily ? FAMILY_LABEL[previousFamily] : "unassigned"}.`);
    };
  }

  const rename = async (row: Row) => {
    if (busy) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === row.name) return;
    await run(row, "name", () => actions.options.update({ table, id: row.id, name: trimmed }), `Renamed to ${trimmed}.`);
    if (!rowError && expanded === row.id) {
      draft = trimmed;
      const active = document.activeElement;
      if (!active || active === document.body || active === saveNameBtn) {
        void restoreFocus(() => panelEl?.querySelector<HTMLElement>(`#name-${row.id}`));
      }
    } else if (rowError && (!document.activeElement || document.activeElement === document.body)) {
      void restoreFocus(
        () => saveNameBtn,
        () => panelEl?.querySelector<HTMLElement>(`#name-${row.id}`),
      );
    }
  };

  function adjacentRowId(row: Row, inSourceGroup = false): number | null {
    const visible =
      grouped && list === "tasting_note"
        ? inSourceGroup
          ? (groups.find((g) => groupKey(g.family) === groupKey(row.family))?.rows ?? [])
          : groups.flatMap((g) => (isOpen(g.family) ? g.rows : []))
        : rows;
    const idx = visible.findIndex((r) => r.id === row.id);
    if (idx < 0) return null;
    return visible[idx + 1]?.id ?? visible[idx - 1]?.id ?? null;
  }

  function focusAfterRowRemoved(row: Row, nextId: number | null) {
    void restoreFocus(
      () => (nextId !== null ? panelEl?.querySelector<HTMLElement>(`[data-row-toggle="${nextId}"]`) : null),
      () =>
        panelEl?.querySelector<HTMLElement>(`#family-${groupKey(row.family)} button`) ??
        firstFocusable(toolbarEl) ??
        emptyEl,
    );
  }

  function startConfirmMerge() {
    if (busy) return;
    rowError = null;
    confirmMerge = true;
    void focusAfterTick(() => backMergeBtn);
  }

  function cancelConfirmMerge() {
    if (busy) return;
    rowError = null;
    confirmMerge = false;
    void restoreFocus(() => mergeBtn);
  }

  function startConfirmDelete(id: number) {
    if (busy) return;
    rowError = null;
    confirmDelete = id;
    void focusAfterTick(() => keepDeleteBtn);
  }

  function cancelConfirmDelete() {
    if (busy) return;
    rowError = null;
    confirmDelete = null;
    void restoreFocus(() => deleteBtn);
  }

  const merge = async (row: Row) => {
    if (busy) return;
    const target = mergeTarget;
    if (!target) return;
    const nextId = adjacentRowId(row);
    await run(
      row,
      "merge",
      () => actions.options.merge({ table, id: row.id, into: target.id }),
      `Merged ${row.name} into ${target.name}.`,
      (data) => {
        setOpen(target.family, true);
        return undoMerge(data.undo);
      },
    );
    if (rowError) {
      if (!document.activeElement || document.activeElement === document.body) {
        void restoreFocus(
          () => confirmMergeBtn,
          () => panelEl?.querySelector<HTMLElement>(`#merge-${row.id}`),
        );
      }
      return;
    }
    if (!all.some((r) => r.id === row.id)) focusAfterRowRemoved(row, nextId);
  };

  const remove = async (row: Row) => {
    if (busy) return;
    const nextId = adjacentRowId(row);
    await run(row, "delete", () => actions.options.delete({ table, id: row.id }), `Deleted ${row.name}.`);
    if (rowError) {
      if (!document.activeElement || document.activeElement === document.body) {
        void restoreFocus(
          () => confirmDeleteBtn,
          () => deleteBtn,
        );
      }
      return;
    }
    if (!all.some((r) => r.id === row.id)) focusAfterRowRemoved(row, nextId);
  };

  async function setFamily(row: Row, select: HTMLSelectElement) {
    if (busy) {
      select.value = row.family ?? "";
      return;
    }
    const previousFamily = row.family ?? null;
    const nextFamily = (select.value || null) as Family | null;
    if (nextFamily === previousFamily) {
      if (rowError?.id === row.id) rowError = null;
      return;
    }

    const movesGroup = grouped && list === "tasting_note";
    const nextId = movesGroup ? adjacentRowId(row, true) : null;

    await run(
      row,
      "family",
      () => actions.options.update({ table: "tags", id: row.id, family: nextFamily }),
      `${row.name} is now ${nextFamily ? FAMILY_LABEL[nextFamily] : "unassigned"}.`,
      () => undoFamily(row, previousFamily),
      movesGroup,
    );
    if (rowError) {
      select.value = row.family ?? "";
      if (!document.activeElement || document.activeElement === document.body) {
        void restoreFocus(() => panelEl?.querySelector<HTMLElement>(`#note-family-${row.id}`));
      }
      return;
    }
    if (movesGroup) {
      const active = document.activeElement;
      if (active && active !== document.body && active.id !== `note-family-${row.id}`) return;
      focusAfterRowRemoved(row, nextId);
    } else {
      await tick();
      if (expanded === row.id && document.activeElement === document.body) {
        document.getElementById(`note-family-${row.id}`)?.focus({ preventScroll: true });
      }
    }
  }

  const summary = (row: Row) => {
    if (list === "tasting_note") return grouped ? "" : row.family ? FAMILY_LABEL[row.family] : "No family";
    if (list === "roasters" && restEnabled && row.rest_min_days != null) return `Rests ${plural(row.rest_min_days, "day")}`;
    return "";
  };
</script>

{#if all.length === 0}
  <p bind:this={emptyEl} tabindex="-1" class="settings-panel m-0 px-5 py-6 text-ui text-muted outline-none">No {meta.label.toLowerCase()} yet. They’re added from a bag.</p>
{:else}
  <div bind:this={toolbarEl} class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 font-ui">
    <SearchField
      class={list === "tasting_note" ? "max-sm:basis-full max-sm:max-w-none" : undefined}
      aria-label={`Search ${meta.label.toLowerCase()}`}
      placeholder={`Search ${meta.label.toLowerCase()}`}
      bind:value={query}
    />
    {#if list === "tasting_note"}
      <button type="button" role="switch" aria-checked={grouped} class="view-switch" onclick={() => setGrouped(!grouped)}>
        <span class="view-switch-track" aria-hidden="true"><span class="view-switch-knob"></span></span>
        Group by family
      </button>
    {/if}
    <span class="text-label text-muted tabular-nums sm:ml-auto">
      {count(all.length)}{unused ? `, ${unused} unused` : ""}{unassigned ? `, ${unassigned} without a family` : ""}
    </span>
    <LiveStatus message={filterStatus} debounce={250} />
  </div>

  {#if rows.length === 0}
    <p class="settings-panel settings-row m-0 text-ui text-muted">Nothing matches “{query.trim()}”.</p>
  {:else if grouped && list === "tasting_note"}
    <div bind:this={panelEl} class="settings-panel">
      {#each groups as g (groupKey(g.family))}
        {const key = $derived(groupKey(g.family))}
        {const open = $derived(isOpen(g.family))}
        <section class="border-line [&+&]:border-t" aria-labelledby={`family-${key}`}>
          <h3 id={`family-${key}`} class="m-0 text-ui">
            <button
              type="button"
              class={`flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-4 py-2 text-left font-ui text-ui font-semibold text-ink hover:bg-sunken/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:px-5 ${g.family ? `tone-${FAMILY_TONE[g.family]}` : ""}`}
              aria-expanded={open}
              aria-controls={open ? `family-notes-${key}` : undefined}
              onclick={() => toggleGroup(g.family)}
            >
              <span class={`size-2.5 shrink-0 rounded-full ${g.family ? "bg-tone-bar" : "border border-muted"}`} aria-hidden="true"></span>
              {g.family ? FAMILY_LABEL[g.family] : "No family"}
              <span class="flex-1 text-label font-normal text-muted tabular-nums">{count(g.rows.length)}</span>
              <span class="inline-flex text-muted"><Icon name={open ? "caret-up" : "caret-down"} size={14} /></span>
            </button>
          </h3>
          {#if open}
            <ul id={`family-notes-${key}`} class="m-0 list-none border-t border-line p-0">
              {#each g.rows as row (row.id)}{@render item(row, true)}{/each}
            </ul>
          {/if}
        </section>
      {/each}
    </div>
  {:else}
    <ul bind:this={panelEl} class="settings-panel">
      {#each rows as row (row.id)}{@render item(row)}{/each}
    </ul>
  {/if}
{/if}

{#snippet item(row: Row, nested = false)}
  {const open = $derived(expanded === row.id)}
  <li class="border-line [&+&]:border-t">
    <button
      type="button"
      data-row-toggle={row.id}
      class={`flex min-h-12 w-full cursor-pointer items-center gap-3 border-0 bg-transparent py-2 text-left font-ui text-ink hover:bg-sunken/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${nested ? "pr-4 pl-9 sm:pr-5 sm:pl-10" : "px-4 sm:px-5"}`}
      aria-expanded={open}
      aria-controls={open ? `edit-${row.id}` : undefined}
      onclick={() => toggle(row)}
    >
      <span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 sm:flex-nowrap">
        {#if list === "tasting_note"}
          <span class={`${row.family ? `chip tone-${FAMILY_TONE[row.family]}` : "chip chip-plain"} max-w-full max-sm:whitespace-normal sm:truncate`}>{row.name}</span>
        {:else}
          <span class="min-w-0 text-base wrap-break-word sm:truncate">{row.name}</span>
        {/if}
        <span class="shrink-0 text-label text-muted tabular-nums">{row.bags ? plural(row.bags, "bag") : "Unused"}</span>
      </span>
      {#if summary(row)}<span class="shrink-0 text-label text-muted tabular-nums">{summary(row)}</span>{/if}
      <span class="text-muted"><Icon name={open ? "caret-up" : "caret-down"} size={14} /></span>
    </button>

    {#if open}
      <div id={`edit-${row.id}`} class={`grid gap-4 border-t border-line bg-sunken/40 py-4 ${nested ? "pr-4 pl-9 sm:pr-5 sm:pl-10" : "px-4 sm:px-5"}`}>
        {#if pendingDiscard && !waiting}
          <DiscardConfirm
            labelId={`discard-tag-${row.id}`}
            class="rounded-md border border-line bg-surface px-3 py-2"
            disabled={busy}
            onDiscard={confirmDiscard}
            onKeepEditing={dismissDiscard}
            bind:keepEditingBtn
          />
        {/if}
        <form
          class="editor-field"
          onsubmit={(e) => {
            e.preventDefault();
            if (draft.trim() && draft.trim() !== row.name) void rename(row);
          }}
        >
          <label class="editor-label" for={`name-${row.id}`}>Name</label>
          <span class="flex flex-wrap gap-2">
            <input
              id={`name-${row.id}`}
              class="field field-small max-w-64 flex-1"
              bind:value={draft}
              {...fieldErrorAttrs(rowError?.id === row.id && rowError.field === "name", `row-error-${row.id}`)}
              oninput={() => {
                if (rowError?.id === row.id) rowError = null;
              }}
            />
            {#if draft.trim() !== row.name}
              <button bind:this={saveNameBtn} type="submit" class="btn btn-small" aria-disabled={busy || !draft.trim() || undefined}>Save name</button>
            {/if}
          </span>
        </form>

        {#if list === "roasters" && restEnabled}
          <div class="editor-field">
            <span class="editor-label">Minimum rest</span>
            <RoasterRestField
              id={row.id}
              name={row.name}
              days={row.rest_min_days ?? null}
              bare
              onsaved={(days) => (row.rest_min_days = days)}
              onDirtyChange={(dirty, saving) => {
                restDirty = dirty;
                restSaving = saving;
              }}
            />
            <span class="text-label text-muted sm:col-start-2">Leave blank to use the roast level’s Ready day.</span>
          </div>
        {/if}

        {#if list === "tasting_note"}
          <label class="editor-field">
            <span class="editor-label">Flavor family</span>
            <select
              id={`note-family-${row.id}`}
              class="field field-small max-w-64"
              value={row.family ?? ""}
              aria-disabled={busy || undefined}
              {...fieldErrorAttrs(rowError?.id === row.id && rowError.field === "family", `row-error-${row.id}`)}
              onchange={(e) => void setFamily(row, e.currentTarget)}
            >
              <option value="">No family</option>
              {#each FAMILIES as f (f)}<option value={f}>{FAMILY_LABEL[f]}</option>{/each}
            </select>
          </label>
        {/if}

        <form
          class="editor-field"
          onsubmit={(e) => {
            e.preventDefault();
            if (busy || !mergeTarget) return;
            if (!confirmMerge) return void startConfirmMerge();
            void merge(row);
          }}
        >
          <label class="editor-label" for={`merge-${row.id}`}>Merge into</label>
          <span class="grid gap-2">
            <span class="flex flex-wrap gap-2">
              <select
                id={`merge-${row.id}`}
                class="field field-small max-w-64 flex-1"
                bind:value={mergeInto}
                onchange={() => {
                  confirmMerge = false;
                  if (rowError?.id === row.id) rowError = null;
                }}
              >
                <option value={null}>Pick a {meta.singular}…</option>
                {#each all.filter((r) => r.id !== row.id) as r (r.id)}
                  <option value={r.id}>{r.name}</option>
                {/each}
              </select>
              {#if mergeTarget}
                {#if confirmMerge}
                  <span class="flex items-center gap-2">
                    <button bind:this={confirmMergeBtn} type="submit" class="btn btn-small btn-danger" aria-disabled={busy || undefined}>Yes, merge</button>
                    <button bind:this={backMergeBtn} type="button" class="btn btn-small btn-quiet" aria-disabled={busy || undefined} onclick={cancelConfirmMerge}>Back</button>
                  </span>
                {:else}
                  <button bind:this={mergeBtn} type="submit" class="btn btn-small btn-quiet" aria-disabled={busy || undefined}>Merge</button>
                {/if}
              {/if}
            </span>
            {#if confirmMerge && mergeTarget}
              <span class="text-label text-muted">
                {row.bags ? `Moves ${plural(row.bags, "bag")} to ${mergeTarget.name}` : `Folds ${row.name} into ${mergeTarget.name}`} and removes {row.name}. You can undo right after.
              </span>
            {/if}
          </span>
        </form>

        <div class="flex flex-wrap items-center justify-between gap-2 text-ui">
          {#if row.bags}
            <a class="hit-inline inline-flex items-center no-underline hover:underline" href={route(`/all?${filter}=${row.id}`)}>Show {plural(row.bags, "bag")}</a>
          {:else}
            <span class="text-muted">No bags use this {meta.singular}.</span>
          {/if}
          {#if row.bags === 0}
            {#if confirmDelete === row.id}
              <span class="flex items-center gap-2">
                <button bind:this={confirmDeleteBtn} type="button" class="btn btn-small btn-danger" aria-disabled={busy || undefined} onclick={() => void remove(row)}>Yes, delete</button>
                <button bind:this={keepDeleteBtn} type="button" class="btn btn-small btn-quiet" aria-disabled={busy || undefined} onclick={cancelConfirmDelete}>Keep</button>
              </span>
            {:else}
              <button bind:this={deleteBtn} type="button" class="row-action row-action-danger" aria-disabled={busy || undefined} onclick={() => startConfirmDelete(row.id)}>Delete</button>
            {/if}
          {/if}
        </div>

        <LiveStatus
          id={`row-error-${row.id}`}
          message={rowError?.id === row.id ? rowError.message : ""}
          politeness="alert"
          visibility="visible"
          class="note note-error block empty:hidden"
        />
      </div>
    {/if}
  </li>
{/snippet}

