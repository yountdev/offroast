<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import { NETWORK_ERROR, actions, route } from "../../lib/client";
  import { untrack, type Snippet } from "svelte";
  import { runBagTransition } from "../../lib/bag-transitions";
  import { deviceToday } from "../../lib/device-today.svelte";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import type { Bag, Freeze } from "../../lib/db/bags";
  import { reloadWithToast, type ToastSpec } from "../../lib/toast";
  import { formatDate, plural, STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import { type BagLifecycleAction, bagMenuItems } from "../../shared/bag-menu";
  import { daysBetween } from "../../shared/dates";
  import { bagFullTitle, bagTitle, usesExplicitName } from "../../shared/bag-title";
  import Icon, { type IconName } from "../Icon.svelte";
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

  type DateField = "roasted" | "opened" | "emptied";

  let busy = $state(false);
  let error = $state("");
  let editingFreeze = $state<number | null>(null);
  let draft = $state({ started_on: "", ended_on: "" });
  let confirmRemove = $state<number | null>(null);
  let editingDate = $state<DateField | null>(null);
  let errorAt = $state<string | null>(null);
  let dateDraft = $state("");
  let historyEl = $state<HTMLUListElement>();
  let freezeEditEl = $state<HTMLDivElement>();
  let dateEditEl = $state<HTMLDivElement>();
  let menuEl = $state<HTMLDivElement>();
  let menuButtonEl = $state<HTMLButtonElement>();
  let menuOpen = $state(false);

  const doses = $derived(hasFrozenDoses(bag));
  const title = $derived(bagTitle(bag, coffeeName));
  const fullTitle = $derived(bagFullTitle(bag, coffeeName));
  const primaryAction = $derived<{ action: BagLifecycleAction; label: string; icon: IconName } | null>(
    bag.state === "sealed"
      ? { action: "open", label: "Open bag", icon: "scissors" }
      : bag.state === "frozen"
        ? { action: "thaw", label: "Thaw", icon: "box-arrow-up" }
        : null,
  );
  const compact = typeof matchMedia === "function" ? new MediaQuery("(width < 40rem)") : null;
  const menuId = $derived(`bag-detail-menu-${bag.id}`);
  const menuItems = $derived(
    bagMenuItems(bag.state, doses).filter((item) => item.action !== primaryAction?.action),
  );
  const editInMenu = $derived(compact?.current && primaryAction && menuItems.length > 0);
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

  async function runLifecycle(action: BagLifecycleAction) {
    const fromMenu = menuOpen;
    if (menuOpen) menuEl?.hidePopover?.();
    busy = true;
    error = "";
    errorAt = null;
    let succeeded = false;
    try {
      const result = await runBagTransition({
        id: bag.id,
        action,
        today,
        prevState: bag.state,
        bagName: fullTitle,
        doses,
        opened_on: bag.opened_on,
        emptied_on: bag.emptied_on,
      });
      if (result.error) {
        error = result.error.message;
        return;
      }
      succeeded = true;
      reloadWithToast(result.toast);
    } catch {
      error = NETWORK_ERROR;
    } finally {
      if (!succeeded) {
        busy = false;
        if (fromMenu) void focusAfterTick(() => menuButtonEl);
      }
    }
  }

  function positionMenu(popover: HTMLElement, trigger: HTMLElement) {
    const r = trigger.getBoundingClientRect();
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    const floor =
      bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
    const below = r.bottom + 4 + height <= floor - 8;
    popover.style.left = `${left}px`;
    popover.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)}px`;
  }

  function onMenuToggle(event: Event) {
    const open = (event as ToggleEvent).newState === "open";
    menuOpen = open;
    if (!open) {
      if (!busy && menuEl && (menuEl.contains(document.activeElement) || document.activeElement === document.body)) {
        menuButtonEl?.focus();
      }
      return;
    }
    if (menuEl && menuButtonEl) positionMenu(menuEl, menuButtonEl);
    menuEl?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus();
  }

  function onMenuKeydown(event: KeyboardEvent) {
    if (!menuEl) return;
    if (event.key === "Escape") {
      event.preventDefault();
      menuEl.hidePopover?.();
      menuOpen = false;
      menuButtonEl?.focus();
      return;
    }
    const items = [...menuEl.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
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
    confirmRemove = null;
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
  const gapLabel = "absolute -translate-y-1/2 bg-surface px-1.5 text-micro leading-none text-muted tabular-nums";
  const linkButton =
    "relative inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-muted hover:text-ink after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']";
  const rowActions =
    "col-start-3 flex items-center justify-end text-label";
  const freezeContext = (f: Freeze) =>
    `${f.mode === "doses" ? "frozen doses" : "freeze"} ${formatDate(f.started_on)} to ${f.ended_on ? formatDate(f.ended_on) : "now"}`;

  // "Dec 13 to 27, 2026" within a month, and one year when both dates share it.
  function formatRange(from: string, to: string | null): string {
    const start = formatDate(from);
    if (!to) return `${start} to now`;
    const end = formatDate(to);
    if (from.slice(0, 4) !== to.slice(0, 4)) return `${start} to ${end}`;
    const shortStart = start.replace(/, \d{4}$/, "");
    return `${shortStart} to ${from.slice(0, 7) === to.slice(0, 7) ? end.replace(/^\D+/, "") : end}`;
  }

  const rowError = $derived(error && errorAt ? errorAt : null);

  type HistoryEntry =
    | { kind: "opened" | "emptied"; key: string; sort: string; label: string; tone: string; value: string | null }
    | { kind: "freeze"; key: string; sort: string; freeze: Freeze };
  type RoastEntry = { kind: "roasted"; key: string; label: string; tone: string; value: string };

  const events = $derived(
    [
      ...(showOpened
        ? [{ kind: "opened" as const, key: "opened", sort: `${bag.opened_on ?? ""}0`, label: "Opened", tone: STATE_TONE.open, value: bag.opened_on }]
        : []),
      ...bag.freezes.map((f) => ({ kind: "freeze" as const, key: `freeze-${f.id}`, sort: `${f.started_on}1`, freeze: f })),
      ...(showEmptied
        ? [{ kind: "emptied" as const, key: "emptied", sort: `${bag.emptied_on ?? "9999-12-31"}2`, label: "Emptied", tone: STATE_TONE.empty, value: bag.emptied_on }]
        : []),
    ].sort((a, b) => a.sort.localeCompare(b.sort)) as HistoryEntry[],
  );
  // A roast date alone isn't a history: the bag's header already shows it.
  const history = $derived<(HistoryEntry | RoastEntry)[]>(
    bag.roast_date && events.length ? [{ kind: "roasted", key: "roasted", label: "Roasted", tone: "brown", value: bag.roast_date }, ...events] : events,
  );

  // Days between one row and the next, written on the line that divides them.
  const gaps = $derived.by(() => {
    const found = new Map<string, string>();
    let since: string | null = null;
    let word = "rested";
    for (const entry of history) {
      const start = entry.kind === "freeze" ? entry.freeze.started_on : entry.value;
      const end = entry.kind === "freeze" ? entry.freeze.ended_on : entry.value;
      if (since && start && start > since) found.set(entry.key, `${plural(daysBetween(since, start), "day")} ${word}`);
      if (entry.kind === "opened" && start) word = "open";
      since = end;
    }
    return found;
  });

  // A roast date can't come after the bag was first frozen or opened.
  const roastMax = $derived([today, bag.opened_on, ...bag.freezes.map((f) => f.started_on)].filter(Boolean).sort()[0] as string);
  const dateLimits = (field: DateField) =>
    field === "roasted"
      ? { min: undefined, max: roastMax }
      : field === "opened"
        ? { min: bag.roast_date ?? undefined, max: bag.emptied_on ?? today }
        : { min: bag.opened_on ?? undefined, max: today };
  const DATE_KEY = { roasted: "roast_date", opened: "opened_on", emptied: "emptied_on" } as const;
  const DATE_SAVED = { roasted: "Roast date saved.", opened: "Opened date saved.", emptied: "Emptied date saved." };

  function startEditDate(field: DateField) {
    editingDate = field;
    errorAt = null;
    dateDraft = bag[DATE_KEY[field]] ?? today;
    void focusFirstAfterTick(() => dateEditEl);
  }

  function cancelEditDate(field: DateField) {
    editingDate = null;
    void restoreFocus(() => historyEl?.querySelector<HTMLElement>(`[data-date-edit="${field}"]`));
  }

  const saveDate = (field: DateField, value: string | null) => {
    errorAt = field;
    return act(() => actions.bags.update({ id: bag.id, [DATE_KEY[field]]: value, today }), {
      message: DATE_SAVED[field],
    });
  };
</script>

<svelte:window onscroll={() => { if (menuOpen && !busy) menuEl?.hidePopover?.(); }} />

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

    <div class="flex flex-wrap items-center gap-2 pt-0.5 max-sm:grid max-sm:w-full max-sm:grid-cols-[1fr_1fr_auto] max-sm:[&>*]:min-h-11 max-sm:[&>*]:justify-center max-sm:[&>*]:gap-1.5 max-sm:[&>*]:px-2 max-sm:[&>*]:leading-tight">
      {#if primaryAction}
        <button
          type="button"
          class="btn btn-small"
          disabled={busy}
          onclick={() => runLifecycle(primaryAction.action)}
        >
          <Icon name={primaryAction.icon} size={16} /> {primaryAction.label}
        </button>
      {/if}
      <button type="button" class="btn btn-small btn-quiet" onclick={() => document.getElementById("new-note")?.focus()}>
        <Icon name="note-pencil" size={16} /> Add note
      </button>
      {#if !editInMenu}<a class="btn btn-small btn-quiet no-underline max-sm:last:col-span-2" href={route(`/bags/${bag.id}/edit`)}>
        <Icon name="pencil-simple" size={16} /> Edit
      </a>{/if}
      {#if menuItems.length > 0}
        <button
          bind:this={menuButtonEl}
          type="button"
          class="btn btn-small btn-quiet px-2 max-sm:min-w-11 pointer-coarse:min-w-11"
          popovertarget={menuId}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Actions for ${fullTitle}`}
          disabled={busy}
        >
          <Icon name="dots-three" size={20} />
        </button>
      {/if}
    </div>
  </div>

  {#if menuItems.length > 0}
    <div
      bind:this={menuEl}
      id={menuId}
      popover
      role="menu"
      aria-labelledby={`${menuId}-title`}
      class="bag-menu"
      ontoggle={onMenuToggle}
      onkeydown={onMenuKeydown}
    >
      <p id={`${menuId}-title`} role="presentation" class="bag-menu-title">{fullTitle}</p>
      {#if editInMenu}
        <a role="menuitem" class="bag-menu-item no-underline" href={route(`/bags/${bag.id}/edit`)}>
          <Icon name="pencil-simple" size={16} /> Edit
        </a>
      {/if}
      {#each menuItems as item (item.action)}
        <button
          type="button"
          role="menuitem"
          class="bag-menu-item"
          disabled={busy}
          onclick={() => runLifecycle(item.action)}
        >
          <Icon name={item.icon} size={17} />
          {item.label}
        </button>
      {/each}
    </div>
  {/if}

  {#if error && !errorAt}<p class="note note-error" role="alert">{error}</p>{/if}
</div>

{#snippet historySection()}
  {#if history.length}
    <section class="rounded-md border border-line bg-surface px-5 py-4">
      <h2 class="panel-heading mb-3">History</h2>
      <ul bind:this={historyEl} class="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 p-0 font-ui text-ui">
        {#each history as entry (entry.key)}
          <li class="relative col-span-full grid grid-cols-subgrid items-baseline gap-y-0.5 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0">
            {#if gaps.has(entry.key)}<span class="{gapLabel} -top-px left-3">{gaps.get(entry.key)}</span>{/if}
            {#if entry.kind === "freeze"}
              {const f = $derived(entry.freeze)}
              {#if editingFreeze === f.id}
                <div bind:this={freezeEditEl} class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
                  <label class="stack">
                    Frozen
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
                  {#if f.ended_on !== null}
                    <div class="ml-auto flex items-center gap-5 self-center text-label">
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
                        <RowActionButton label="Keep" context={freezeContext(f)} class={linkButton} data-freeze-cancel={f.id} onclick={() => cancelRemoveFreeze(f.id)} />
                      {:else}
                        <RowActionButton
                          label="Remove"
                          context={freezeContext(f)}
                          class="{linkButton} hover:text-danger"
                          data-freeze-remove={f.id}
                          onclick={() => startRemoveFreeze(f.id)}
                        />
                      {/if}
                    </div>
                  {/if}
                  {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-label text-danger" role="alert">{error}</p>{/if}
                </div>
              {:else}
                <span class="chip tone-{STATE_TONE.frozen} justify-center">{f.mode === "doses" ? "Frozen doses" : "Frozen"}</span>
                <div class="min-w-0">
                  <p class="m-0 text-ink">
                    <span class="whitespace-nowrap">{formatRange(f.started_on, f.ended_on)}</span>
                  </p>
                </div>
                <span class={rowActions}>
                  <RowActionButton label="Edit" context={freezeContext(f)} class={linkButton} data-freeze-edit={f.id} onclick={() => startEditFreeze(f)} />
                </span>
                {#if rowError === entry.key}<p class="col-span-full m-0 text-label text-danger" role="alert">{error}</p>{/if}
              {/if}
            {:else if editingDate === entry.kind}
              <div bind:this={dateEditEl} class="col-span-full flex flex-wrap items-end gap-[0.6rem]">
                <label class="stack">
                  {entry.label}
                  <DateInput
                    class="field field-small w-40"
                    {...dateLimits(entry.kind)}
                    aria-invalid={rowError === entry.key || undefined}
                    aria-describedby={rowError === entry.key ? `${entry.key}-error` : undefined}
                    bind:value={dateDraft}
                  />
                </label>
                <div class="flex flex-wrap gap-[0.4rem]">
                  <button type="button" class="btn btn-small" disabled={busy || !dateDraft} onclick={() => saveDate(entry.kind, dateDraft)}>Save</button>
                  {#if entry.value && entry.kind !== "roasted"}
                    <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => saveDate(entry.kind, null)}>Clear</button>
                  {/if}
                  <button type="button" class="btn btn-small btn-quiet" onclick={() => cancelEditDate(entry.kind)}>Cancel</button>
                </div>
                {#if rowError === entry.key}<p id="{entry.key}-error" class="m-0 w-full text-label text-danger" role="alert">{error}</p>{/if}
              </div>
            {:else}
              <span class="chip tone-{entry.tone} justify-center">{entry.label}</span>
              <div class="min-w-0">
                {#if entry.value}
                  <p class="m-0 text-ink">{formatDate(entry.value)}</p>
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
      {#if bag.state !== "empty" && bag.days_open}
        <div class="relative mt-3 border-t border-line pt-2">
          <span class="{gapLabel} left-3 top-0">{plural(bag.days_open, "day")} open</span>
        </div>
      {/if}
    </section>
  {/if}
{/snippet}

{#if children}{@render children(historySection)}{:else}{@render historySection()}{/if}
