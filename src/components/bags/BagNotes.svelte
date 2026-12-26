<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { actions, demo } from "../../lib/client";
  import type { BagNote } from "../../lib/db/notes";
  import { NOTE_DRAFTS } from "../../lib/note-drafts";
  import { reloadWithToast } from "../../lib/toast";
  import { formatDateTime } from "../../lib/ui";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { MAX_NOTE } from "../../shared/note";
  import { continueList } from "../../shared/note-format";
  import NoteText from "./NoteText.svelte";

  let { bag, notes, timeZone }: { bag: { id: number; created_at: string }; notes: BagNote[]; timeZone?: string } = $props();

  // The bag's creation time is part of the key because SQLite can give a deleted bag's id to a new one.
  const draftKey = untrack(() => `${demo ? "demo:note-draft:" : NOTE_DRAFTS}${bag.id}:${bag.created_at}`);
  const drafts = () => (demo ? sessionStorage : localStorage);

  let draft = $state("");
  /** Open edits by note id. Each is kept in the browser too, so saving another note doesn't lose it. */
  let edits = $state<Record<number, string>>({});
  let confirmDelete = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<{ at: number | "new"; message: string } | null>(null);
  let list = $state<HTMLUListElement>();

  const editsKey = `${draftKey}:edits`;
  // SQLite can give a deleted note's id to a new one too.
  const nameOf = (note: BagNote) => `${note.id}:${note.created_at}`;
  let storageFailed = false;

  onMount(() => {
    try {
      draft ||= drafts().getItem(draftKey) ?? "";
      const kept: Record<string, string> = JSON.parse(drafts().getItem(editsKey) ?? "{}");
      for (const note of notes) if (nameOf(note) in kept) edits[note.id] ??= kept[nameOf(note)];
    } catch {}
    return guardUnsavedChanges(() => storageFailed && (Boolean(draft.trim()) || changedEdits().length > 0));
  });

  const changedEdits = () => notes.filter((note) => note.id in edits && edits[note.id].trim() !== note.body);

  function store(key: string, value: string | null) {
    try {
      if (value === null) drafts().removeItem(key);
      else drafts().setItem(key, value);
    } catch {
      storageFailed = true;
    }
  }

  const keepDraft = () => store(draftKey, draft.trim() ? draft : null);

  function keepEdits() {
    const changed = changedEdits();
    store(editsKey, changed.length ? JSON.stringify(Object.fromEntries(changed.map((note) => [nameOf(note), edits[note.id]]))) : null);
  }

  const tooLong = (text: string) =>
    text.trim().length > MAX_NOTE ? `A note can be at most ${MAX_NOTE.toLocaleString("en-US")} characters. This one has ${text.trim().length.toLocaleString("en-US")}.` : null;

  async function act(at: number | "new", work: () => Promise<{ error?: { message: string } }>, message: string, done: () => void) {
    busy = true;
    error = null;
    const result = await work().catch(() => ({ error: { message: "That didn’t save. Check your connection and try again." } }));
    if (result.error) {
      busy = false;
      error = { at, message: result.error.message };
      return;
    }
    done();
    confirmDelete = null;
    reloadWithToast({ message });
    busy = false;
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    const message = tooLong(draft);
    if (message) error = { at: "new", message };
    else {
      const sent = draft;
      void act("new", () => actions.notes.add({ bag_id: bag.id, body: sent }), "Note saved.", () => {
        // Whatever was typed while it saved stays.
        if (draft.startsWith(sent)) draft = draft.slice(sent.length).trimStart();
        keepDraft();
      });
    }
  }

  function save(event: SubmitEvent, note: BagNote) {
    event.preventDefault();
    const sent = edits[note.id];
    if (busy || !sent.trim()) return;
    const message = tooLong(sent);
    if (message) error = { at: note.id, message };
    else if (sent.trim() === note.body) void stopEditing(note.id);
    else
      void act(note.id, () => actions.notes.update({ id: note.id, body: sent }), "Note saved.", () => {
        if (edits[note.id] === sent) delete edits[note.id];
        keepEdits();
      });
  }

  async function startEditing(note: BagNote) {
    edits[note.id] = note.body;
    confirmDelete = null;
    error = null;
    await tick();
    list?.querySelector<HTMLElement>(`[data-note="${note.id}"] textarea`)?.focus();
  }

  const focusButton = (id: number, name: string) => tick().then(() => list?.querySelector<HTMLElement>(`[data-note="${id}"] [data-${name}]`)?.focus());

  function stopEditing(id: number) {
    delete edits[id];
    keepEdits();
    error = null;
    return focusButton(id, "edit");
  }

  function askDelete(id: number | null, from: number) {
    confirmDelete = id;
    void focusButton(from, id === null ? "delete" : "confirm");
  }

  /** Command or Control with Enter saves. Enter alone starts a new line, or the next item in a list. */
  function onEnter(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    // Safari reports the Enter that finishes composing text as key code 229.
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    const box = event.currentTarget;
    if (event.metaKey || event.ctrlKey) return box.form?.requestSubmit();
    if (event.shiftKey || event.altKey || box.selectionStart !== box.selectionEnd) return;
    const change = continueList(box.value, box.selectionStart);
    if (!change) return;
    event.preventDefault();
    box.setSelectionRange(change.from, change.to);
    // Only execCommand keeps the browser's undo working.
    if (!document.execCommand?.(change.insert ? "insertText" : "delete", false, change.insert)) {
      box.setRangeText(change.insert, change.from, change.to, "end");
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    showCaret(box);
  }

  /** Browsers only scroll to the caret for their own typing. A copy that ends at the caret shows how far down it is. */
  function showCaret(box: HTMLTextAreaElement) {
    const copy = box.cloneNode() as HTMLTextAreaElement;
    copy.removeAttribute("id");
    copy.value = box.value.slice(0, box.selectionEnd);
    copy.style.cssText = `position:absolute;visibility:hidden;field-sizing:fixed;min-height:0;height:0;width:${box.offsetWidth}px`;
    box.after(copy);
    const bottom = copy.scrollHeight;
    copy.remove();
    if (box.scrollTop + box.clientHeight < bottom) box.scrollTop = bottom - box.clientHeight;
    box.scrollIntoView({ block: "nearest" });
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
      placeholder="A recipe, how it tasted…"
      aria-invalid={error?.at === "new" || undefined}
      aria-describedby={error?.at === "new" ? "new-note-error" : undefined}
      bind:value={draft}
      oninput={() => {
        if (error?.at === "new") error = null;
        keepDraft();
      }}
      onkeydown={onEnter}
    ></textarea>
    {#if error?.at === "new"}<p id="new-note-error" class="note note-error text-label" role="alert">{error.message}</p>{/if}
    <button type="submit" class="btn btn-small btn-quiet justify-self-start" disabled={busy || !draft.trim()}>Save note</button>
  </form>

  {#if notes.length}
    <ul bind:this={list} class="m-0 mt-4 grid list-none p-0 font-ui">
      {#each notes as note (note.id)}
        <li data-note={note.id} class="border-t border-line py-3 last:pb-0">
          {#if note.id in edits}
            <form class="grid gap-2" onsubmit={(event) => save(event, note)} novalidate>
              <textarea
                class={box}
                rows="2"
                aria-label="Edit note from {formatDateTime(note.created_at, timeZone)}"
                aria-invalid={error?.at === note.id || undefined}
                aria-describedby={error?.at === note.id ? `note-${note.id}-error` : undefined}
                bind:value={edits[note.id]}
                oninput={() => {
                  if (error?.at === note.id) error = null;
                  keepEdits();
                }}
                onkeydown={(event) => {
                  if (event.key === "Escape" && edits[note.id].trim() === note.body) void stopEditing(note.id);
                  onEnter(event);
                }}
              ></textarea>
              {#if error?.at === note.id}<p id="note-{note.id}-error" class="note note-error text-label" role="alert">{error.message}</p>{/if}
              <div class="flex flex-wrap gap-[0.4rem]">
                <button type="submit" class="btn btn-small" disabled={busy || !edits[note.id].trim()}>Save</button>
                <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => stopEditing(note.id)}>Cancel</button>
              </div>
            </form>
          {:else}
            <div class="flex flex-wrap items-center justify-between gap-x-4">
              <time datetime={note.created_at} class="text-label text-muted">{formatDateTime(note.created_at, timeZone)}</time>
              <span class="-mr-2.5 flex items-center">
                {#if confirmDelete === note.id}
                  <button type="button" data-confirm aria-label="Confirm delete" class="row-action row-action-danger" disabled={busy} onclick={() => act(note.id, () => actions.notes.delete({ id: note.id }), "Note deleted.", keepEdits)}>Confirm</button>
                  <button type="button" class="row-action" disabled={busy} onclick={() => askDelete(null, note.id)}>Cancel</button>
                {:else}
                  <button type="button" data-edit class="row-action" disabled={busy} onclick={() => startEditing(note)} aria-label="Edit note from {formatDateTime(note.created_at, timeZone)}">Edit</button>
                  <button type="button" data-delete class="row-action" disabled={busy} onclick={() => askDelete(note.id, note.id)} aria-label="Delete note from {formatDateTime(note.created_at, timeZone)}">Delete</button>
                {/if}
              </span>
            </div>
            <NoteText text={note.body} />
            {#if error?.at === note.id}<p class="note note-error text-label" role="alert">{error.message}</p>{/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
