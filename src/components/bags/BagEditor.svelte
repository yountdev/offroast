<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack, type Snippet } from "svelte";
  import type { Bag, Freeze } from "../../lib/db/bags";
  import { queueToast, reloadWithToast, type ToastSpec } from "../../lib/toast";
  import { plural, STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import { daysBetween } from "../../shared/dates";
  import Icon from "../Icon.svelte";
  import { hasFrozenDoses } from "../../shared/rest";
  import BagForm from "./BagForm.svelte";
  import { bagValues, type BagValues, type PickerLists } from "./types";

  let { bag, lists, today, children }: { bag: Bag; lists: PickerLists; today: string; children?: Snippet } = $props();

  let editingBag = $state(false);
  let pickDate = $state(false);
  let moveDate = $state(untrack(() => today));
  let busy = $state(false);
  let busyAction = $state<"pick" | "upload" | null>(null);
  let error = $state("");
  let editingFreeze = $state<number | null>(null);
  let draft = $state({ started_on: "", ended_on: "" });
  let confirmRemove = $state<number | null>(null);
  let editingDate = $state<"opened" | "emptied" | null>(null);
  let errorAt = $state<string | null>(null);
  let dateDraft = $state("");
  let confirmDelete = $state(false);
  let confirmRemoveImage = $state(false);
  let formDirty = $state(false);
  let confirmDiscardTop = $state(false);
  let suppressUnload = $state(false);
  let imageChoices = $state<string[]>([]);

  const doses = $derived(hasFrozenDoses(bag));
  const frozen = $derived(bag.state === "frozen");
  const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const show = (iso: string) => dateFormat.format(new Date(`${iso}T00:00:00Z`));
  const metaLinks = $derived(
    [
      bag.roaster && { label: bag.roaster.name, href: `/all?roaster=${bag.roaster.id}` },
      bag.origin && { label: bag.origin.name, href: `/all?origin=${bag.origin.id}` },
    ].filter((x): x is { label: string; href: string } => Boolean(x)),
  );

  async function act(
    work: () => Promise<{ error?: { message: string } }>,
    afterToast?: ToastSpec,
    after?: () => void,
  ) {
    busy = true;
    suppressUnload = true;
    error = "";
    const result = await work();
    if (!result.error) errorAt = null;
    if (result.error) {
      busy = false;
      suppressUnload = false;
      error = result.error.message;
      return;
    }
    if (after) {
      if (afterToast) queueToast(afterToast);
      after();
    } else {
      reloadWithToast(afterToast);
    }
  }

  async function save(values: BagValues) {
    const { state, ...rest } = values;
    const { error: err } = await actions.bags.update({ id: bag.id, ...rest, ...(frozen ? {} : { state }), today });
    if (err) return err.message;
    queueToast({ message: "Saved." });
    location.assign(`/bags/${bag.id}`);
    return null;
  }

  async function pickProductImage() {
    busy = true;
    busyAction = "pick";
    error = "";
    const res = await actions.bags.listImages({ id: bag.id });
    if (res.error) {
      busy = false;
      busyAction = null;
      error = res.error.message;
      return;
    }
    if (res.data.urls.length === 1) {
      const saved = await actions.bags.setImageFromUrl({ id: bag.id, imageUrl: res.data.urls[0] });
      if (saved.error) {
        busy = false;
        busyAction = null;
        error = saved.error.message;
        return;
      }
      suppressUnload = true;
      queueToast({ message: "Photo updated." });
      location.assign(`/bags/${bag.id}`);
      return;
    }
    imageChoices = res.data.urls;
    busy = false;
    busyAction = null;
  }

  async function uploadPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    busy = true;
    busyAction = "upload";
    error = "";
    const form = new FormData();
    form.set("file", file);
    const res = await fetch(`/api/bags/${bag.id}/image`, { method: "POST", body: form });
    if (!res.ok) {
      busy = false;
      busyAction = null;
      error = (await res.text()) || "Upload failed.";
      input.value = "";
      return;
    }
    suppressUnload = true;
    queueToast({ message: "Photo uploaded." });
    location.assign(`/bags/${bag.id}`);
  }

  function closeEditor() {
    editingBag = false;
    formDirty = false;
    confirmDiscardTop = false;
  }

  function requestTopCancel() {
    if (formDirty && !confirmDiscardTop) {
      confirmDiscardTop = true;
      return;
    }
    closeEditor();
  }

  function startEditFreeze(f: Freeze) {
    editingFreeze = f.id;
    errorAt = null;
    confirmRemove = null;
    draft = { started_on: f.started_on, ended_on: f.ended_on ?? "" };
  }

  const saveFreeze = (f: Freeze) => {
    errorAt = `freeze-${f.id}`;
    return act(
      () =>
        actions.bags.editFreeze({
          id: f.id,
          started_on: draft.started_on,
          ...(f.ended_on === null ? {} : { ended_on: draft.ended_on }),
          today,
        }),
      { message: "Freeze updated." },
    );
  };

  const frozenFrom = $derived(bag.state === "frozen" ? bag.freezes.find((f) => f.ended_on === null)?.state_before : undefined);
  const showOpened = $derived(Boolean(bag.opened_on) || bag.state === "open" || bag.state === "empty" || frozenFrom === "open");
  const showEmptied = $derived(bag.state === "empty");
  const openedDetail = $derived(
    [
      bag.rest_at_open !== null && `rested ${plural(bag.rest_at_open, "day")}`,
      bag.state !== "empty" && bag.days_open !== null && `open ${plural(bag.days_open, "day")} so far`,
    ]
      .filter(Boolean)
      .join(", "),
  );
  const emptiedDetail = $derived(bag.days_open !== null ? `open ${plural(bag.days_open, "day")}` : "");

  const rowError = $derived(error && errorAt ? errorAt : null);

  type HistoryEntry =
    | { kind: "opened" | "emptied"; key: string; sort: string; label: string; tone: string; value: string | null; detail: string }
    | { kind: "freeze"; key: string; sort: string; freeze: Freeze };

  const history = $derived(
    [
      ...(showOpened
        ? [{ kind: "opened" as const, key: "opened", sort: `${bag.opened_on ?? ""}0`, label: "Opened", tone: STATE_TONE.open, value: bag.opened_on, detail: openedDetail }]
        : []),
      ...bag.freezes.map((f) => ({ kind: "freeze" as const, key: `freeze-${f.id}`, sort: `${f.started_on}1`, freeze: f })),
      ...(showEmptied
        ? [{ kind: "emptied" as const, key: "emptied", sort: `${bag.emptied_on ?? "9999-12-31"}2`, label: "Emptied", tone: STATE_TONE.empty, value: bag.emptied_on, detail: emptiedDetail }]
        : []),
    ].sort((a, b) => a.sort.localeCompare(b.sort)) as HistoryEntry[],
  );

  function startEditDate(field: "opened" | "emptied") {
    editingDate = field;
    errorAt = null;
    dateDraft = (field === "opened" ? bag.opened_on : bag.emptied_on) ?? today;
  }

  const saveDate = (field: "opened" | "emptied", value: string | null) => {
    errorAt = field;
    return act(
      () =>
        actions.bags.update(
          field === "opened" ? { id: bag.id, opened_on: value, today } : { id: bag.id, emptied_on: value, today },
        ),
      { message: field === "opened" ? "Opened date saved." : "Emptied date saved." },
    );
  };
</script>

<div class="mb-5 grid gap-3">
  <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div class="grid min-w-0 gap-2">
      <h1 class="m-0 text-[clamp(1.75rem,5vw,2.35rem)] leading-[1.12]">{bag.name}</h1>
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-ui text-[0.95rem]">
        <a class={`chip tone-${STATE_TONE[bag.state]} no-underline hover:underline`} href={`/all?state=${bag.state}`}>
          {STATE_LABEL[bag.state]}
        </a>
        {#if metaLinks.length > 0}
          <span class="inline-flex flex-wrap items-center text-muted">
            {#each metaLinks as m, i (m.href)}
              {#if i > 0}<span class="mx-2 text-muted/45 select-none" aria-hidden="true">/</span>{/if}<a class="text-muted no-underline hover:text-ink hover:underline" href={m.href}>{m.label}</a>
            {/each}
          </span>
        {/if}
      </div>
    </div>

    {#if !editingBag}
      <div class="flex flex-wrap items-center gap-2 pt-0.5 max-sm:[&>button]:gap-1.5 max-sm:[&>button]:px-2">
        {#if bag.state === "sealed"}
          <button type="button" class="btn btn-small" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "open", today }), { message: `${bag.name} opened.`, undo: { type: "state", id: bag.id, state: "sealed", opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="coffee" size={16} /> Open bag
          </button>
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today: moveDate }), { message: `${bag.name} frozen.` })}>
            <Icon name="snowflake" size={16} /> Freeze
          </button>
        {:else if bag.state === "open"}
          {#if !doses}
            <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today: moveDate }), { message: `${bag.name} frozen.` })}>
              <Icon name="snowflake" size={16} /> Freeze bag
            </button>
            <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today: moveDate, mode: "doses" }), { message: `${bag.name} frozen in single doses.` })}>
              <Icon name="test-tube" size={16} /> Freeze single doses
            </button>
          {/if}
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "empty", today }), { message: `${bag.name} marked empty.`, undo: { type: "state", id: bag.id, state: "open", doses, opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="check-circle" size={16} /> Mark empty
          </button>
        {:else if bag.state === "frozen"}
          <button type="button" class="btn btn-small" disabled={busy} onclick={() => act(() => actions.bags.thaw({ id: bag.id, today: moveDate }), { message: `${bag.name} thawed.` })}>
            <Icon name="sun" size={16} /> Thaw
          </button>
        {:else}
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "open", today }), { message: `${bag.name} reopened.`, undo: { type: "state", id: bag.id, state: "empty", opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="coffee" size={16} /> Reopen
          </button>
        {/if}
        <button
          type="button"
          class="btn btn-small btn-quiet"
          onclick={() => {
            editingBag = true;
            confirmDelete = false;
            error = "";
          }}
        >
          <Icon name="pencil-simple" size={16} /> Edit
        </button>
      </div>
    {/if}
  </div>

  {#if !editingBag && bag.state !== "empty" && !doses}
    <div class="flex flex-wrap items-center gap-2 font-ui text-[0.85rem]">
      {#if pickDate}
        <label class="inline-flex items-center gap-2 text-muted">
          <span>{frozen ? "Thaw date" : "Freeze date"}</span>
          <input class="field field-small" type="date" max={today} bind:value={moveDate} />
        </label>
        {#if moveDate !== today}
          <button
            type="button"
            class="inline-flex cursor-pointer items-center border-0 bg-transparent px-1 font-ui text-[0.85rem] text-accent underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-2"
            onclick={() => (moveDate = today)}
          >
            Reset to today
          </button>
        {/if}
        <button
          type="button"
          class="inline-flex cursor-pointer items-center border-0 bg-transparent px-1 font-ui text-[0.85rem] text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2"
          onclick={() => (pickDate = false)}
        >
          Done
        </button>
      {:else}
        <button
          type="button"
          class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-[0.82rem] text-muted hover:text-ink pointer-coarse:min-h-11"
          onclick={() => (pickDate = true)}
        >
          {moveDate === today ? (frozen ? "Thaw on another date…" : "Freeze on another date…") : `${frozen ? "Thaw" : "Freeze"} date: ${show(moveDate)}`}
        </button>
      {/if}
    </div>
  {/if}

  {#if error && !errorAt}<p class="note note-error" role="alert">{error}</p>{/if}
</div>

{#if !editingBag}
  {#if children}
    {@render children()}
  {/if}

  {#if history.length}
    <section class="mt-5 rounded-md border border-line bg-surface px-5 py-4">
      <h2 class="mt-0 mb-3 text-[1rem] font-semibold">History</h2>
      <ul class="m-0 grid list-none divide-y divide-line p-0 font-ui text-[0.9rem]">
        {#each history as entry (entry.key)}
          <li class="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
            {#if entry.kind === "freeze"}
              {@const f = entry.freeze}
              {#if editingFreeze === f.id}
                <div class="flex flex-wrap items-end gap-[0.6rem]">
                  <label class="stack">
                    Frozen
                    <input
                      class="field field-small"
                      type="date"
                      min={bag.roast_date ?? undefined}
                      max={f.ended_on !== null && draft.ended_on ? draft.ended_on : today}
                      aria-invalid={rowError === entry.key || undefined}
                      aria-describedby={rowError === entry.key ? `${entry.key}-error` : undefined}
                      bind:value={draft.started_on}
                    />
                  </label>
                  {#if f.ended_on !== null}
                    <label class="stack">
                      Thawed
                      <input
                        class="field field-small"
                        type="date"
                        min={draft.started_on || undefined}
                        max={today}
                        aria-invalid={rowError === entry.key || undefined}
                        aria-describedby={rowError === entry.key ? `${entry.key}-error` : undefined}
                        bind:value={draft.ended_on}
                      />
                    </label>
                  {/if}
                  <div class="flex flex-wrap gap-[0.4rem]">
                    <button type="button" class="btn btn-small" disabled={busy} onclick={() => saveFreeze(f)}>Save</button>
                    <button type="button" class="btn btn-small btn-quiet" onclick={() => (editingFreeze = null)}>Cancel</button>
                  </div>
                  {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-[0.85rem] text-danger" role="alert">{error}</p>{/if}
                </div>
              {:else}
                <span>
                  <span class="chip tone-{STATE_TONE.frozen} min-w-[4.5rem] justify-center">{f.mode === "doses" ? "Single-dose" : "Frozen"}</span>
                  <span class="ml-1.5">{show(f.started_on)} to {f.ended_on ? show(f.ended_on) : "now"}</span>
                  <span class="muted tabular-nums"> ({plural(daysBetween(f.started_on, f.ended_on ?? today), "day")})</span>
                </span>
                <span class="flex items-center gap-3 text-[0.85rem]">
                  <button type="button" class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2" onclick={() => startEditFreeze(f)}>Edit</button>
                  {#if f.ended_on !== null}
                    {#if confirmRemove === f.id}
                      <button
                        type="button"
                        class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui font-semibold text-danger pointer-coarse:min-h-11 pointer-coarse:px-2"
                        disabled={busy}
                        onclick={() => {
                          errorAt = entry.key;
                          act(() => actions.bags.deleteFreeze({ id: f.id, today }), { message: "Freeze removed." });
                        }}
                      >
                        Confirm remove
                      </button>
                      <button type="button" class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2" onclick={() => (confirmRemove = null)}>Cancel</button>
                    {:else}
                      <button
                        type="button"
                        class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-danger pointer-coarse:min-h-11 pointer-coarse:px-2"
                        onclick={() => (confirmRemove = f.id)}
                      >
                        Remove
                      </button>
                    {/if}
                  {/if}
                </span>
                {#if rowError === entry.key}<p class="m-0 w-full text-[0.85rem] text-danger" role="alert">{error}</p>{/if}
              {/if}
            {:else if editingDate === entry.kind}
              <div class="flex flex-wrap items-end gap-[0.6rem]">
                <label class="stack">
                  {entry.label}
                  <input
                    class="field field-small"
                    type="date"
                    min={entry.kind === "opened" ? (bag.roast_date ?? undefined) : (bag.opened_on ?? undefined)}
                    max={entry.kind === "opened" ? (bag.emptied_on ?? today) : today}
                    aria-invalid={rowError === entry.key || undefined}
                    aria-describedby={rowError === entry.key ? `${entry.key}-error` : undefined}
                    bind:value={dateDraft}
                  />
                </label>
                <div class="flex flex-wrap gap-[0.4rem]">
                  <button type="button" class="btn btn-small" disabled={busy || !dateDraft} onclick={() => saveDate(entry.kind, dateDraft)}>Save</button>
                  {#if entry.value}
                    <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => saveDate(entry.kind, null)}>Clear</button>
                  {/if}
                  <button type="button" class="btn btn-small btn-quiet" onclick={() => (editingDate = null)}>Cancel</button>
                </div>
                {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-[0.85rem] text-danger" role="alert">{error}</p>{/if}
              </div>
            {:else}
              <span>
                <span class="chip tone-{entry.tone} min-w-[4.5rem] justify-center">{entry.label}</span>
                {#if entry.value}
                  <span class="ml-1.5">{show(entry.value)}</span>
                  {#if entry.detail}<span class="muted tabular-nums"> ({entry.detail})</span>{/if}
                {:else}
                  <span class="muted ml-1.5">Not recorded</span>
                {/if}
              </span>
              <button type="button" class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2 text-[0.85rem]" onclick={() => startEditDate(entry.kind)}>
                {entry.value ? "Edit" : "Add date"}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{:else}
  <section class="rounded-md border border-line bg-surface p-5">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 class="m-0 text-[1.15rem]">Edit bag</h2>
      <div class="flex flex-wrap items-center gap-2 font-ui text-[0.88rem]">
        {#if confirmDiscardTop}
          <span class="text-muted">Discard changes?</span>
          <button type="button" class="btn btn-small btn-danger" onclick={closeEditor}>Discard</button>
          <button type="button" class="btn btn-small btn-quiet" onclick={() => (confirmDiscardTop = false)}>Keep</button>
        {:else}
          <button type="button" class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-[0.88rem] text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2" onclick={requestTopCancel}>
            Cancel
          </button>
        {/if}
      </div>
    </div>

    <div class="mb-5 flex flex-wrap items-center gap-2 border-b border-line pb-4 font-ui text-[0.85rem]">
      <span class="mr-1 text-muted">Photo</span>
      {#if bag.product_url}
        <button
          type="button"
          class="btn btn-small btn-quiet"
          disabled={busy}
          onclick={pickProductImage}
        >
          {busyAction === "pick" ? "Fetching…" : bag.image_key ? "Change image" : "Pick image"}
        </button>
      {/if}
      <label class={`btn btn-small btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${busy ? "opacity-60" : ""}`}>
        {busyAction === "upload" ? "Uploading…" : "Upload photo"}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" class="sr-only" disabled={busy} onchange={uploadPhoto} />
      </label>
      {#if bag.image_key}
        {#if confirmRemoveImage}
          <span class="text-muted">Remove photo?</span>
          <button
            type="button"
            class="btn btn-small btn-danger"
            disabled={busy}
            onclick={() => act(() => actions.bags.removeImage({ id: bag.id }), { message: "Photo removed." })}
          >
            Yes, remove
          </button>
          <button
            type="button"
            class="btn btn-small btn-quiet"
            onclick={() => (confirmRemoveImage = false)}
          >
            Keep
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-small btn-danger"
            disabled={busy}
            onclick={() => (confirmRemoveImage = true)}
          >
            Remove image
          </button>
        {/if}
      {/if}
    </div>

    {#if imageChoices.length}
      <div class="mb-5 rounded-md border border-line bg-sunken/50 p-3">
        <div class="mb-2 flex items-center justify-between gap-2 font-ui text-[0.82rem] text-muted">
          <span>Choose a photo from the product page</span>
          <button type="button" class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2" onclick={() => (imageChoices = [])}>
            Dismiss
          </button>
        </div>
        <div class="flex gap-2.5 overflow-x-auto pb-1">
          {#each imageChoices as url, i (url)}
            <button
              type="button"
              aria-label={`Use photo ${i + 1}`}
              disabled={busy}
              class="shrink-0 overflow-hidden rounded-md border border-line bg-surface p-0 transition-colors motion-reduce:transition-none hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
              onclick={() => act(() => actions.bags.setImageFromUrl({ id: bag.id, imageUrl: url }), { message: "Photo updated." })}
            >
              <img src={url} alt="" class="size-20 object-cover" loading="lazy" />
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <BagForm
      initial={bagValues(bag)}
      {lists}
      {today}
      {frozen}
      {suppressUnload}
      onDirtyChange={(d) => {
        formDirty = d;
        if (!d) confirmDiscardTop = false;
      }}
      submitLabel="Save changes"
      submit={save}
      onCancel={closeEditor}
    >
      {#snippet footerRight()}
        {#if confirmDelete}
          <div class="flex flex-wrap items-center gap-2 font-ui text-[0.88rem]">
            <span class="text-muted">Delete permanently?</span>
            <button
              type="button"
              class="btn btn-small btn-danger"
              disabled={busy}
              onclick={() => act(() => actions.bags.delete({ id: bag.id }), { message: `Deleted ${bag.name}.` }, () => location.assign("/all"))}
            >
              Yes, delete
            </button>
            <button type="button" class="btn btn-small btn-quiet" onclick={() => (confirmDelete = false)}>Keep</button>
          </div>
        {:else}
          <button type="button" class="btn btn-danger" onclick={() => (confirmDelete = true)}>Delete bag</button>
        {/if}
      {/snippet}
    </BagForm>
  </section>
{/if}
