<script module lang="ts">
  // The redraw after a save remounts this component, which hands focus back here.
  let refocusBagId: number | null = null;
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { NETWORK_ERROR, actions } from "../../lib/client";
  import type { Bag } from "../../lib/db/bags";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { safeGetJson, safeRemoveItem, safeSetItem } from "../../lib/storage";
  import { reloadWithToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { FAMILY_TONE } from "../../lib/ui";
  import LiveStatus from "../LiveStatus.svelte";
  import RowActionButton from "../RowActionButton.svelte";
  import Picker from "./Picker.svelte";
  import TagChips from "./TagChips.svelte";
  import { newNoteTone, type PickerOption } from "./types";

  interface Props {
    bag: Bag;
    today: string;
    editing?: boolean;
  }

  let { bag, today, editing = $bindable(false) }: Props = $props();

  let rootEl = $state<HTMLDivElement>();
  let editorEl = $state<HTMLDivElement>();
  let draft = $state<string[]>([]);
  let busy = $state(false);
  let error = $state("");
  let savedOptions = $state.raw<PickerOption[]>([]);

  // Reassigned on save, until the refreshed bag arrives.
  let displayedNotes = $derived(bag.tasting_notes);
  const draftKey = untrack(() => `tasting-draft:${bag.id}:${bag.created_at}`);
  let storageFailed = false;

  const pickerOptions = $derived.by(() => {
    const byLower = new Map<string, PickerOption>();
    for (const opt of savedOptions) {
      byLower.set(opt.name.toLocaleLowerCase(), opt);
    }
    for (const tag of displayedNotes) {
      const key = tag.name.toLocaleLowerCase();
      if (!byLower.has(key)) {
        byLower.set(key, { name: tag.name, tone: tag.family ? FAMILY_TONE[tag.family] : null });
      }
    }
    return [...byLower.values()];
  });

  const isDirty = $derived.by(() => {
    const current = displayedNotes.map((t) => t.name);
    if (draft.length !== current.length) return true;
    return draft.some((name, index) => name !== current[index]);
  });

  onMount(() => {
    const kept = safeGetJson<string[]>(draftKey);
    if (kept) {
      draft = kept;
      editing = true;
      void loadOptions();
    }
    if (refocusBagId === bag.id) {
      refocusBagId = null;
      void restoreFocus(triggerButton);
    }
    return guardUnsavedChanges(() => storageFailed && editing && isDirty);
  });

  $effect(() => {
    if (editing && isDirty) storageFailed = !safeSetItem(draftKey, JSON.stringify(draft));
    else safeRemoveItem(draftKey);
  });

  function triggerButton(): HTMLButtonElement | null {
    return rootEl?.querySelector<HTMLButtonElement>("[data-tasting-notes-trigger]") ?? null;
  }

  /** Fetched on every edit, so renames and deletes made in Lists show up. */
  async function loadOptions() {
    try {
      const { data } = await actions.options.list();
      if (!data) return;
      savedOptions = data.tags
        .filter((tag) => tag.kind === "tasting_note")
        .map((tag) => ({ name: tag.name, tone: tag.family ? FAMILY_TONE[tag.family] : null }));
    } catch {
      // Suggestions are a convenience: notes can still be typed.
    }
  }

  function startEditing() {
    if (busy) return;
    draft = displayedNotes.map((t) => t.name);
    error = "";
    editing = true;
    void loadOptions();
    void focusAfterTick(() => editorEl?.querySelector<HTMLInputElement>('input[role="combobox"]'));
  }

  async function cancelEdit() {
    if (busy) return;
    editing = false;
    error = "";
    await restoreFocus(triggerButton);
  }

  async function save() {
    if (busy) return;
    const input = editorEl?.querySelector<HTMLInputElement>('input[role="combobox"]');
    if (input && document.activeElement === input) input.blur();
    busy = true;
    error = "";
    const tastingNotes = [...draft];
    try {
      const res = await actions.bags.update({
        id: bag.id,
        tasting_notes: tastingNotes,
        today,
      });
      if (res.error) {
        error = res.error.message;
        return;
      }
      if (res.data?.tasting_notes) displayedNotes = res.data.tasting_notes;
      editing = false;
      refocusBagId = bag.id;
      reloadWithToast({ message: "Tasting notes saved.", tone: "open" });
      await restoreFocus(triggerButton);
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busy = false;
    }
  }

  function onEditorKeydownCapture(event: KeyboardEvent) {
    if (event.key !== "Escape" || busy) return;
    const input = editorEl?.querySelector<HTMLInputElement>('input[role="combobox"]');
    const listOpen = input?.getAttribute("aria-expanded") === "true";
    const hasQuery = Boolean(input?.value.trim());
    const hasSelectedChip = Boolean(editorEl?.querySelector('[aria-pressed="true"]'));
    if (listOpen || hasQuery || hasSelectedChip) return;
    if (!isDirty) {
      event.preventDefault();
      void cancelEdit();
    }
  }
</script>

<div bind:this={rootEl}>
  {#if editing}
    <div
      bind:this={editorEl}
      data-tasting-notes-editor
      data-shortcut-safe
      class="grid gap-3 pt-1"
      onkeydowncapture={onEditorKeydownCapture}
    >
      <Picker
        label="Tasting notes"
        options={pickerOptions}
        multiple
        colored
        ordered
        inlineDropdown
        casing="sentence"
        toneForNew={newNoteTone}
        invalid={Boolean(error)}
        describedBy={error ? "tasting-notes-error" : undefined}
        bind:value={draft}
      />
      <LiveStatus
        id="tasting-notes-error"
        message={error}
        politeness="alert"
        visibility="visible"
        class="note note-error m-0 block text-label empty:hidden"
      />
      <div class="flex flex-wrap items-center gap-[0.4rem]">
        <button
          type="button"
          class="btn btn-small"
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          onmousedown={(event) => event.preventDefault()}
          onclick={save}
        >
          Save
        </button>
        <button
          type="button"
          class="btn btn-small btn-quiet"
          aria-disabled={busy || undefined}
          onmousedown={(event) => event.preventDefault()}
          onclick={cancelEdit}
        >
          Cancel
        </button>
      </div>
    </div>
  {:else if displayedNotes.length > 0}
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <TagChips tags={displayedNotes} colored />
      <RowActionButton
        label="Edit"
        context="tasting notes"
        class="row-action -my-1 px-2 text-label"
        data-tasting-notes-trigger
        onclick={startEditing}
      />
    </div>
  {:else}
    <RowActionButton
      label="Add notes"
      context=""
      class="row-action -my-1 -ml-2 px-2 text-label"
      data-tasting-notes-trigger
      onclick={startEditing}
    />
  {/if}
</div>
