<script lang="ts">
  import { NETWORK_ERROR, actions, route } from "../../lib/client";
  import { untrack, type Snippet } from "svelte";
  import { deviceToday } from "../../lib/device-today.svelte";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import type { Bag, Freeze } from "../../lib/db/bags";
  import { reloadWithToast, type ToastSpec } from "../../lib/toast";
  import { formatDate, plural, STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import { daysBetween } from "../../shared/dates";
  import { bagTitle, usesExplicitName } from "../../shared/bag-title";
  import Icon from "../Icon.svelte";
  import DateInput from "../DateInput.svelte";
  import RowActionButton from "../RowActionButton.svelte";
  import { hasFrozenDoses } from "../../shared/rest";

  let {
    bag,
    today: serverToday,
    coffeeName = true,
    children,
  }: { bag: Bag; today: string; coffeeName?: boolean; children?: Snippet<[Snippet]> } = $props();
  const day = deviceToday(untrack(() => serverToday));
  const today = $derived(day.value);

  let busy = $state(false);
  let error = $state("");
  let editingFreeze = $state<number | null>(null);
  let draft = $state({ started_on: "", ended_on: "" });
  let confirmRemove = $state<number | null>(null);
  let editingDate = $state<"opened" | "emptied" | null>(null);
  let errorAt = $state<string | null>(null);
  let dateDraft = $state("");
  let historyEl = $state<HTMLUListElement>();
  let freezeEditEl = $state<HTMLDivElement>();
  let dateEditEl = $state<HTMLDivElement>();

  const doses = $derived(hasFrozenDoses(bag));
  const title = $derived(bagTitle(bag, coffeeName));
  const meta = $derived(
    [
      bag.roaster && { label: bag.roaster.name, href: `/all?roaster=${bag.roaster.id}` },
      usesExplicitName(bag, coffeeName) && bag.origin && { label: bag.origin.name, href: null },
    ].filter((x): x is { label: string; href: string | null } => Boolean(x)),
  );

  async function act(work: () => Promise<{ error?: { message: string } }>, afterToast?: ToastSpec) {
    busy = true;
    error = "";
    let succeeded = false;
    try {
      const result = await work();
      if (result.error) {
        error = result.error.message;
        return;
      }
      succeeded = true;
      errorAt = null;
      reloadWithToast(afterToast);
    } catch {
      error = NETWORK_ERROR;
    } finally {
      if (!succeeded) busy = false;
    }
  }

  function startEditFreeze(f: Freeze) {
    editingFreeze = f.id;
    errorAt = null;
    confirmRemove = null;
    draft = { started_on: f.started_on, ended_on: f.ended_on ?? "" };
    void focusFirstAfterTick(() => freezeEditEl);
  }

  function cancelEditFreeze(id: number) {
    editingFreeze = null;
    void restoreFocus(() => historyEl?.querySelector<HTMLElement>(`[data-freeze-edit="${id}"]`));
  }

  function startRemoveFreeze(id: number) {
    confirmRemove = id;
    void focusAfterTick(() => historyEl?.querySelector<HTMLElement>(`[data-freeze-cancel="${id}"]`));
  }

  function cancelRemoveFreeze(id: number) {
    confirmRemove = null;
    void restoreFocus(() => historyEl?.querySelector<HTMLElement>(`[data-freeze-remove="${id}"]`));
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
    "relative inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']";
  const rowActions =
    "col-start-2 mt-1.5 flex items-center gap-5 text-label sm:col-start-3 sm:mt-0 sm:justify-end";
  const freezeContext = (f: Freeze) =>
    `${f.mode === "doses" ? "frozen doses" : "freeze"} ${formatDate(f.started_on)} to ${f.ended_on ? formatDate(f.ended_on) : "now"}`;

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
    void focusFirstAfterTick(() => dateEditEl);
  }

  function cancelEditDate(field: "opened" | "emptied") {
    editingDate = null;
    void restoreFocus(() => historyEl?.querySelector<HTMLElement>(`[data-date-edit="${field}"]`));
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

    <div class="flex flex-wrap items-center gap-2 pt-0.5 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:[&>*]:min-h-11 max-sm:[&>*]:justify-center max-sm:[&>*]:gap-1.5 max-sm:[&>*]:px-2 max-sm:[&>*]:leading-tight max-sm:[&>*:last-child:nth-child(odd)]:col-span-2">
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
        <button type="button" class="btn btn-small btn-quiet" onclick={() => document.getElementById("new-note")?.focus()}>
          <Icon name="note-pencil" size={16} /> Add note
        </button>
        <a class="btn btn-small btn-quiet no-underline" href={route(`/bags/${bag.id}/edit`)}>
          <Icon name="pencil-simple" size={16} /> Edit
        </a>
      </div>
  </div>

  {#if error && !errorAt}<p class="note note-error" role="alert">{error}</p>{/if}
</div>

{#snippet historySection()}
  {#if history.length}
    <section class="rounded-md border border-line bg-surface px-5 py-4">
      <h2 class="panel-heading mb-3">History</h2>
      <ul bind:this={historyEl} class="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)] gap-x-3 p-0 font-ui text-ui sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        {#each history as entry (entry.key)}
          <li class="col-span-full grid grid-cols-subgrid items-baseline gap-y-0.5 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0">
            {#if entry.kind === "freeze"}
              {@const f = entry.freeze}
              {#if editingFreeze === f.id}
                <div bind:this={freezeEditEl} class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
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
                    <button type="button" class="btn btn-small btn-quiet" onclick={() => cancelEditFreeze(f.id)}>Cancel</button>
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
                  <RowActionButton label="Edit" context={freezeContext(f)} class={linkButton} data-freeze-edit={f.id} onclick={() => startEditFreeze(f)} />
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
                        Confirm remove<span class="sr-only"> {freezeContext(f)}</span>
                      </button>
                      <RowActionButton label="Cancel" context={freezeContext(f)} class={linkButton} data-freeze-cancel={f.id} onclick={() => cancelRemoveFreeze(f.id)} />
                    {:else}
                      <RowActionButton
                        label="Remove"
                        context={freezeContext(f)}
                        class="{linkButton} hover:text-danger"
                        data-freeze-remove={f.id}
                        onclick={() => startRemoveFreeze(f.id)}
                      />
                    {/if}
                  {/if}
                </span>
                {#if rowError === entry.key}<p class="col-span-full m-0 text-label text-danger" role="alert">{error}</p>{/if}
              {/if}
            {:else if editingDate === entry.kind}
              <div bind:this={dateEditEl} class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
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
                  <button type="button" class="btn btn-small btn-quiet" onclick={() => cancelEditDate(entry.kind)}>Cancel</button>
                </div>
                {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-label text-danger" role="alert">{error}</p>{/if}
              </div>
            {:else}
              <span class="chip tone-{entry.tone} justify-self-start">{entry.label}</span>
              <div class="min-w-0">
                {#if entry.value}
                  <p class="m-0 text-ink">{formatDate(entry.value)}</p>
                  {#if entry.detail.length}<p class="m-0 text-label text-muted">{#each entry.detail as part, i (part)}{#if i > 0}{", "}{/if}<span>{part}</span>{/each}</p>{/if}
                {:else}
                  <p class="m-0 text-muted">Not recorded</p>
                {/if}
              </div>
              <span class={rowActions}>
                <RowActionButton label={entry.value ? "Edit" : "Add date"} context={entry.value ? `${entry.label} date` : `for ${entry.label}`} class={linkButton} data-date-edit={entry.kind} onclick={() => startEditDate(entry.kind)} />
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#if children}{@render children(historySection)}{:else}{@render historySection()}{/if}
