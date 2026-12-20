<script lang="ts">
  import { actions, demo, navigate, route, upload } from "../../lib/client";
  import { tick, untrack, type Snippet } from "svelte";
  import { toast } from "svelte-sonner";
  import { deviceToday } from "../../lib/device-today.svelte";
  import type { Bag, Freeze } from "../../lib/db/bags";
  import { queueToast, reloadWithToast, type ToastSpec } from "../../lib/toast";
  import { formatDate, plural, STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import { daysBetween } from "../../shared/dates";
  import { bagTitle, usesExplicitName } from "../../shared/bag-title";
  import Icon from "../Icon.svelte";
  import DateInput from "../DateInput.svelte";
  import { hasFrozenDoses } from "../../shared/rest";
  import BagForm from "./BagForm.svelte";
  import { bagValues, type BagSubmit, type PickerLists } from "./types";
  import type { OrderChoices } from "../../lib/db/pricing";

  let {
    bag,
    lists,
    today: serverToday,
    pricing = null,
    agtron = false,
    coffeeName = true,
    rest = false,
    children,
  }: { bag: Bag; lists: PickerLists; today: string; pricing?: OrderChoices | null; agtron?: boolean; coffeeName?: boolean; rest?: boolean; children?: Snippet<[Snippet]> } = $props();
  const day = deviceToday(untrack(() => serverToday));
  const today = $derived(day.value);

  let editingBag = $state(false);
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
  let suppressUnload = $state(false);
  let imageKey = $state<string | null>(untrack(() => bag.image_key));
  let photoChanged = $state(false);
  let imageChoices = $state<string[]>([]);
  let removeImageTrigger = $state<HTMLButtonElement>();
  let keepImageBtn = $state<HTMLButtonElement>();
  let deleteTrigger = $state<HTMLButtonElement>();
  let keepDeleteBtn = $state<HTMLButtonElement>();
  const editDraftKey = $derived(`${demo ? "demo" : "offroast"}:edit-draft:${bag.id}`);

  const doses = $derived(hasFrozenDoses(bag));
  const frozen = $derived(bag.state === "frozen");
  const title = $derived(bagTitle(bag, coffeeName));
  const meta = $derived(
    [
      bag.roaster && { label: bag.roaster.name, href: `/all?roaster=${bag.roaster.id}` },
      usesExplicitName(bag, coffeeName) && bag.origin && { label: bag.origin.name, href: null },
    ].filter((x): x is { label: string; href: string | null } => Boolean(x)),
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

  async function save(values: BagSubmit) {
    const { state, ...rest } = values;
    const { error: err } = await actions.bags.update({ id: bag.id, ...rest, ...(frozen ? {} : { state }), today });
    if (err) return err.message;
    queueToast({ message: "Saved." });
    navigate(`/bags/${bag.id}`);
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
      await selectImageChoice(res.data.urls[0]);
      return;
    }
    imageChoices = res.data.urls;
    busy = false;
    busyAction = null;
  }

  async function selectImageChoice(imageUrl: string) {
    busy = true;
    busyAction = "pick";
    error = "";
    const saved = await actions.bags.setImageFromUrl({ id: bag.id, imageUrl });
    busy = false;
    busyAction = null;
    if (saved.error) {
      error = saved.error.message;
      return;
    }
    imageKey = saved.data.image_key;
    imageChoices = [];
    photoChanged = true;
    toast.success("Photo updated.");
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
    const res = demo ? await upload(bag.id, file) : await fetch(`/api/bags/${bag.id}/image`, { method: "POST", body: form });
    busy = false;
    busyAction = null;
    input.value = "";
    if (!res.ok) {
      error = (await res.text()) || "Upload failed.";
      return;
    }
    let nextKey: string | null = `upload-${bag.id}`;
    try {
      const data = (await res.json()) as { image_key?: string };
      if (data.image_key) nextKey = data.image_key;
    } catch {}
    imageKey = nextKey;
    imageChoices = [];
    photoChanged = true;
    toast.success("Photo uploaded.");
  }

  async function removePhoto() {
    busy = true;
    error = "";
    const res = await actions.bags.removeImage({ id: bag.id });
    busy = false;
    if (res.error) {
      error = res.error.message;
      return;
    }
    imageKey = null;
    confirmRemoveImage = false;
    photoChanged = true;
    toast.success("Photo removed.");
  }

  function closeEditor() {
    if (photoChanged) {
      suppressUnload = true;
      navigate(`/bags/${bag.id}`);
      return;
    }
    editingBag = false;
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
      bag.rest_at_open !== null && `${plural(bag.rest_at_open, "day")} rested when opened`,
      bag.state !== "empty" && bag.days_open !== null && `open ${plural(bag.days_open, "day")} so far`,
    ]
      .filter((part): part is string => Boolean(part))
      .map((part, i) => (i === 0 ? part[0].toUpperCase() + part.slice(1) : part)),
  );
  const emptiedDetail = $derived(bag.days_open !== null ? [`Open ${plural(bag.days_open, "day")}`] : []);

  const linkButton =
    "inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2";
  const rowActions =
    "col-start-2 flex items-center gap-4 text-label pointer-coarse:-mx-2 pointer-coarse:-mb-2 pointer-coarse:gap-1 sm:col-start-3 sm:justify-end sm:pointer-coarse:mb-0";

  const rowError = $derived(error && errorAt ? errorAt : null);

  type HistoryEntry =
    | { kind: "opened" | "emptied"; key: string; sort: string; label: string; tone: string; value: string | null; detail: string[] }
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
      <h1 class="page-title">{title}</h1>
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-ui text-base">
        <span class={`chip tone-${STATE_TONE[bag.state]}`}>
          {STATE_LABEL[bag.state]}
        </span>
        {#if meta.length > 0}
          <span class="inline-flex flex-wrap items-center text-muted">
            {#each meta as m, i (m.label)}
              {#if i > 0}<span class="mx-2 text-muted/45 select-none" aria-hidden="true">/</span>{/if}{#if m.href}<a class="text-muted no-underline hover:text-ink hover:underline" href={route(m.href)}>{m.label}</a>{:else}<span>{m.label}</span>{/if}
            {/each}
          </span>
        {/if}
      </div>
    </div>

    {#if !editingBag}
      <div class="flex flex-wrap items-center gap-2 pt-0.5 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:[&>button]:min-h-11 max-sm:[&>button]:justify-center max-sm:[&>button]:gap-1.5 max-sm:[&>button]:px-2 max-sm:[&>button]:leading-tight max-sm:[&>button:last-child:nth-child(odd)]:col-span-2">
        {#if bag.state === "sealed"}
          <button type="button" class="btn btn-small" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "open", today }), { message: `${title} opened.`, undo: { type: "state", id: bag.id, state: "sealed", opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="scissors" size={16} /> Open bag
          </button>
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today }), { message: `${title} frozen.`, undo: { type: "thaw", id: bag.id } })}>
            <Icon name="snowflake" size={16} /> Freeze
          </button>
        {:else if bag.state === "open"}
          {#if !doses}
            <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today }), { message: `${title} frozen.`, undo: { type: "thaw", id: bag.id } })}>
              <Icon name="snowflake" size={16} /> Freeze bag
            </button>
            <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today, mode: "doses" }), { message: `${title} frozen as doses.`, undo: { type: "thaw", id: bag.id } })}>
              <Icon name="test-tube" size={16} /> Freeze doses
            </button>
          {/if}
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "empty", today }), { message: `${title} marked empty.`, undo: { type: "state", id: bag.id, state: "open", doses, opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="check-circle" size={16} /> Mark empty
          </button>
        {:else if bag.state === "frozen"}
          <button type="button" class="btn btn-small" disabled={busy} onclick={() => act(() => actions.bags.thaw({ id: bag.id, today }), { message: `${title} thawed.`, undo: { type: "freeze", id: bag.id } })}>
            <Icon name="box-arrow-up" size={16} /> Thaw
          </button>
        {:else}
          <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => act(() => actions.bags.update({ id: bag.id, state: "open", today }), { message: `${title} reopened.`, undo: { type: "state", id: bag.id, state: "empty", opened_on: bag.opened_on, emptied_on: bag.emptied_on } })}>
            <Icon name="arrow-counter-clockwise" size={16} /> Reopen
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

  {#if error && !errorAt}<p class="note note-error" role="alert">{error}</p>{/if}
</div>

{#snippet historySection()}
  {#if history.length}
    <section class="rounded-md border border-line bg-surface px-5 py-4">
      <h2 class="panel-heading mb-3">History</h2>
      <ul class="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)] gap-x-3 p-0 font-ui text-ui sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        {#each history as entry (entry.key)}
          <li class="col-span-full grid grid-cols-subgrid items-baseline gap-y-0.5 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0">
            {#if entry.kind === "freeze"}
              {@const f = entry.freeze}
              {#if editingFreeze === f.id}
                <div class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
                  <label class="stack">
                    Froze
                    <DateInput
                      class="field field-small w-40"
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
                      <DateInput
                        class="field field-small w-40"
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
                  {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-label text-danger" role="alert">{error}</p>{/if}
                </div>
              {:else}
                <span class="chip tone-{STATE_TONE.frozen} justify-self-start">{f.mode === "doses" ? "Froze doses" : "Froze"}</span>
                <div class="min-w-0">
                  <p class="m-0 text-ink">
                    <span class="whitespace-nowrap">{formatDate(f.started_on)}</span> to <span class="whitespace-nowrap">{f.ended_on ? formatDate(f.ended_on) : "now"}</span>
                  </p>
                  <p class="m-0 text-label text-muted">{f.ended_on ? plural(daysBetween(f.started_on, f.ended_on), "day") : `${plural(daysBetween(f.started_on, today), "day")} so far`}</p>
                </div>
                <span class={rowActions}>
                  <button type="button" class={linkButton} onclick={() => startEditFreeze(f)}>Edit</button>
                  {#if f.ended_on !== null}
                    {#if confirmRemove === f.id}
                      <button
                        type="button"
                        class="{linkButton} font-semibold text-danger hover:text-danger"
                        disabled={busy}
                        onclick={() => {
                          errorAt = entry.key;
                          act(() => actions.bags.deleteFreeze({ id: f.id, today }), { message: "Freeze removed." });
                        }}
                      >
                        Confirm remove
                      </button>
                      <button type="button" class={linkButton} onclick={() => (confirmRemove = null)}>Cancel</button>
                    {:else}
                      <button
                        type="button"
                        class="{linkButton} hover:text-danger"
                        onclick={() => (confirmRemove = f.id)}
                      >
                        Remove
                      </button>
                    {/if}
                  {/if}
                </span>
                {#if rowError === entry.key}<p class="col-span-full m-0 text-label text-danger" role="alert">{error}</p>{/if}
              {/if}
            {:else if editingDate === entry.kind}
              <div class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
                <label class="stack">
                  {entry.label}
                  <DateInput
                    class="field field-small w-40"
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
                {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-label text-danger" role="alert">{error}</p>{/if}
              </div>
            {:else}
              <span class="chip tone-{entry.tone} justify-self-start">{entry.label}</span>
              <div class="min-w-0">
                {#if entry.value}
                  <p class="m-0 text-ink">{formatDate(entry.value)}</p>
                  {#if entry.detail.length}<p class="m-0 text-label text-muted">{#each entry.detail as part, i (part)}{#if i > 0}{", "}{/if}<span class="whitespace-nowrap">{part}</span>{/each}</p>{/if}
                {:else}
                  <p class="m-0 text-muted">Not recorded</p>
                {/if}
              </div>
              <span class={rowActions}>
                <button type="button" class={linkButton} onclick={() => startEditDate(entry.kind)}>
                  {entry.value ? "Edit" : "Add date"}
                </button>
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#if !editingBag}
  {#if children}{@render children(historySection)}{:else}{@render historySection()}{/if}
{:else}
  <section class="rounded-md border border-line bg-surface p-5">
    <div class="mb-4">
      <h2 class="m-0 text-card">Edit bag</h2>
    </div>

    <div class="mb-5 flex flex-wrap items-center gap-2 border-b border-line pb-4 font-ui text-label">
      <span class="mr-1 text-muted">Photo</span>
      {#if bag.product_url && !demo}
        <button
          type="button"
          class="btn btn-small btn-quiet"
          disabled={busy}
          onclick={pickProductImage}
        >
          {busyAction === "pick" ? "Fetching…" : imageKey ? "Change image" : "Pick image"}
        </button>
      {/if}
      <label class={`btn btn-small btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${busy ? "opacity-60" : ""}`}>
        {busyAction === "upload" ? "Uploading…" : "Upload photo"}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" class="sr-only" disabled={busy} onchange={uploadPhoto} />
      </label>
      {#if imageKey}
        {#if confirmRemoveImage}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <span
            class="inline-flex flex-wrap items-center gap-2"
            onkeydown={(e) => {
              if (e.key === "Escape") {
                confirmRemoveImage = false;
                void tick().then(() => removeImageTrigger?.focus());
              }
            }}
          >
            <span class="text-muted">Remove photo?</span>
            <button
              type="button"
              class="btn btn-small btn-danger"
              disabled={busy}
              onclick={removePhoto}
            >
              Yes, remove
            </button>
            <button
              bind:this={keepImageBtn}
              type="button"
              class="btn btn-small btn-quiet"
              onclick={() => {
                confirmRemoveImage = false;
                void tick().then(() => removeImageTrigger?.focus());
              }}
            >
              Keep
            </button>
          </span>
        {:else}
          <button
            bind:this={removeImageTrigger}
            type="button"
            class="btn btn-small btn-danger"
            disabled={busy}
            onclick={() => {
              confirmRemoveImage = true;
              void tick().then(() => keepImageBtn?.focus());
            }}
          >
            Remove image
          </button>
        {/if}
      {/if}
    </div>

    {#if imageChoices.length}
      <div class="mb-5 rounded-md border border-line bg-sunken/50 p-3">
        <div class="mb-2 flex items-center justify-between gap-2 font-ui text-label text-muted">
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
              onclick={() => selectImageChoice(url)}
            >
              <img src={url} alt="" class="size-20 object-cover" loading="lazy" />
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <BagForm
      initial={bagValues(bag)}
      initialOrder={{ order_id: bag.order_id, item_cents: bag.item_cents }}
      {pricing}
      {agtron}
      {coffeeName}
      {rest}
      {lists}
      {today}
      {frozen}
      {suppressUnload}
      draftKey={editDraftKey}
      submitLabel="Save changes"
      submit={save}
      onCancel={closeEditor}
    />

    <div class="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      {#if confirmDelete}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="flex flex-wrap items-center gap-2 font-ui text-ui"
          onkeydown={(e) => {
            if (e.key === "Escape") {
              confirmDelete = false;
              void tick().then(() => deleteTrigger?.focus());
            }
          }}
        >
          <span class="text-muted">Delete permanently?</span>
          <button
            type="button"
            class="btn btn-danger"
            disabled={busy}
            onclick={() => act(() => actions.bags.delete({ id: bag.id }), { message: `Deleted ${title}.` }, () => navigate("/all"))}
          >
            Yes, delete
          </button>
          <button
            bind:this={keepDeleteBtn}
            type="button"
            class="btn btn-quiet"
            onclick={() => {
              confirmDelete = false;
              void tick().then(() => deleteTrigger?.focus());
            }}
          >
            Keep
          </button>
        </div>
      {:else}
        <button
          bind:this={deleteTrigger}
          type="button"
          class="btn btn-danger"
          onclick={() => {
            confirmDelete = true;
            void tick().then(() => keepDeleteBtn?.focus());
          }}
        >
          Delete bag
        </button>
      {/if}
    </div>
  </section>
{/if}
