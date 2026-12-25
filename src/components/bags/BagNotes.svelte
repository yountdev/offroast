<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { actions, demo } from "../../lib/client";
  import type { BagNote } from "../../lib/db/notes";
  import { reloadWithToast } from "../../lib/toast";
  import { formatDateTime } from "../../lib/ui";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { MAX_NOTE } from "../../shared/note";

  let { bag, notes, timeZone }: { bag: { id: number; created_at: string }; notes: BagNote[]; timeZone?: string } = $props();

  // The bag's creation time is part of the key because SQLite can give a deleted bag's id to a new one.
  const draftKey = untrack(() => `${demo ? "demo" : "offroast"}:note-draft:${bag.id}:${bag.created_at}`);
  const drafts = () => (demo ? sessionStorage : localStorage);

  let draft = $state("");
  let editing = $state<number | null>(null);
  let edited = $state("");
  let confirmDelete = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<{ at: number | "new"; message: string } | null>(null);
  let editBox = $state<HTMLTextAreaElement>();
  let list = $state<HTMLUListElement>();

  const original = $derived(notes.find((n) => n.id === editing)?.body ?? "");

  onMount(() => {
    try {
      draft ||= drafts().getItem(draftKey) ?? "";
    } catch {}
    return guardUnsavedChanges(() => !busy && editing !== null && edited.trim() !== original);
  });

  function keepDraft() {
    try {
      if (draft.trim()) drafts().setItem(draftKey, draft);
      else drafts().removeItem(draftKey);
    } catch {}
  }

  const tooLong = (text: string) =>
    text.trim().length > MAX_NOTE ? `A note can be at most ${MAX_NOTE.toLocaleString("en-US")} characters. This one has ${text.trim().length.toLocaleString("en-US")}.` : null;

  async function act(at: number | "new", work: () => Promise<{ error?: { message: string } }>, message: string) {
    busy = true;
    error = null;
    const result = await work().catch(() => ({ error: { message: "That didn’t save. Check your connection and try again." } }));
    if (result.error) {
      busy = false;
      error = { at, message: result.error.message };
      return;
    }
    if (at === "new") {
      draft = "";
      keepDraft();
    }
    editing = null;
    confirmDelete = null;
    reloadWithToast({ message });
    busy = false;
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    const message = tooLong(draft);
    if (message) error = { at: "new", message };
    else void act("new", () => actions.notes.add({ bag_id: bag.id, body: draft }), "Note saved.");
  }

  function save(event: SubmitEvent, note: BagNote) {
    event.preventDefault();
    if (busy || !edited.trim()) return;
    const message = tooLong(edited);
    if (message) error = { at: note.id, message };
    else if (edited.trim() === note.body) void stopEditing();
    else void act(note.id, () => actions.notes.update({ id: note.id, body: edited }), "Note saved.");
  }

  async function startEditing(note: BagNote) {
    editing = note.id;
    edited = note.body;
    confirmDelete = null;
    error = null;
    await tick();
    editBox?.focus();
  }

  const focusButton = (id: number, name: string) => tick().then(() => list?.querySelector<HTMLElement>(`[data-note="${id}"] [data-${name}]`)?.focus());

  function stopEditing() {
    const id = editing!;
    editing = null;
    error = null;
    return focusButton(id, "edit");
  }

  function askDelete(id: number | null, from: number) {
    confirmDelete = id;
    void focusButton(from, id === null ? "delete" : "confirm");
  }

  /** Command or Control with Enter saves, since Enter alone starts a new line. */
  function saveOnShortcut(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit();
  }

  const box = "field field-grow max-h-[40vh]";
</script>

<section class="rounded-md border border-line bg-surface px-5 py-4">
  <h2 class="panel-heading mb-3">Notes</h2>
  <form class="grid gap-2" onsubmit={add} novalidate>
    <textarea
      id="new-note"
      class="{box} scroll-mt-20"
      rows="2"
      aria-label="New note"
      placeholder="How it brewed, your grind, or anything to remember"
      aria-invalid={error?.at === "new" || undefined}
      aria-describedby={error?.at === "new" ? "new-note-error" : undefined}
      bind:value={draft}
      oninput={() => {
        if (error?.at === "new") error = null;
        keepDraft();
      }}
      onkeydown={saveOnShortcut}
    ></textarea>
    {#if error?.at === "new"}<p id="new-note-error" class="note note-error text-label" role="alert">{error.message}</p>{/if}
    <button type="submit" class="btn btn-small btn-quiet justify-self-start" disabled={busy || !draft.trim()}>Save note</button>
  </form>

  {#if notes.length}
    <ul bind:this={list} class="m-0 mt-4 grid list-none p-0 font-ui">
      {#each notes as note (note.id)}
        <li data-note={note.id} class="border-t border-line py-3 last:pb-0">
          {#if editing === note.id}
            <form class="grid gap-2" onsubmit={(event) => save(event, note)} novalidate>
              <textarea
                bind:this={editBox}
                class={box}
                rows="2"
                aria-label="Edit note from {formatDateTime(note.created_at, timeZone)}"
                aria-invalid={error?.at === note.id || undefined}
                aria-describedby={error?.at === note.id ? `note-${note.id}-error` : undefined}
                bind:value={edited}
                onkeydown={(event) => {
                  if (event.key === "Escape" && edited.trim() === note.body) void stopEditing();
                  saveOnShortcut(event);
                }}
              ></textarea>
              {#if error?.at === note.id}<p id="note-{note.id}-error" class="note note-error text-label" role="alert">{error.message}</p>{/if}
              <div class="flex flex-wrap gap-[0.4rem]">
                <button type="submit" class="btn btn-small" disabled={busy || !edited.trim()}>Save</button>
                <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={stopEditing}>Cancel</button>
              </div>
            </form>
          {:else}
            <div class="flex flex-wrap items-center justify-between gap-x-4">
              <time datetime={note.created_at} class="text-label text-muted">{formatDateTime(note.created_at, timeZone)}</time>
              <span class="-mr-2.5 flex items-center">
                {#if confirmDelete === note.id}
                  <button type="button" data-confirm aria-label="Confirm delete" class="row-action row-action-danger" disabled={busy} onclick={() => act(note.id, () => actions.notes.delete({ id: note.id }), "Note deleted.")}>Confirm</button>
                  <button type="button" class="row-action" disabled={busy} onclick={() => askDelete(null, note.id)}>Cancel</button>
                {:else}
                  <button type="button" data-edit class="row-action" disabled={busy} onclick={() => startEditing(note)} aria-label="Edit note from {formatDateTime(note.created_at, timeZone)}">Edit</button>
                  <button type="button" data-delete class="row-action" disabled={busy} onclick={() => askDelete(note.id, note.id)} aria-label="Delete note from {formatDateTime(note.created_at, timeZone)}">Delete</button>
                {/if}
              </span>
            </div>
            <p class="m-0 mt-0.5 max-w-[70ch] text-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">{note.body}</p>
            {#if error?.at === note.id}<p class="note note-error text-label" role="alert">{error.message}</p>{/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
