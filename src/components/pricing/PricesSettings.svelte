<script lang="ts">
  import { actions, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import { reloadWithToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { formatMoney, moneyInput, parseMoney } from "../../shared/cost";
  import type { OrderListItem, SubscriptionView } from "../../lib/db/pricing";
  import Picker from "../bags/Picker.svelte";
  import FormError from "../FormError.svelte";
  import Icon from "../Icon.svelte";
  import RowActionButton from "../RowActionButton.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import { untrack } from "svelte";

  const errorId = "sub-error";

  let {
    subscriptions,
    orders,
    sellers,
    tracking: trackingInitial,
  }: { subscriptions: SubscriptionView[]; orders: OrderListItem[]; sellers: string[]; tracking: boolean } = $props();
  let tracking = $state(untrack(() => trackingInitial));

  type Draft = { seller: string | null; name: string; bags: string; price: string; shipping: string; tax: string };
  type PendingDiscard =
    | { kind: "cancel" }
    | { kind: "edit"; sub: SubscriptionView | null }
    | { kind: "toggleEnded" };
  const blank: Draft = { seller: null, name: "", bags: "2", price: "", shipping: "", tax: "" };
  let editing = $state<number | "new" | null>(null);
  let draft = $state<Draft>({ ...blank });
  let initialDraft = $state<Draft>({ ...blank });
  let pendingDiscard = $state<PendingDiscard | null>(null);
  let allowUnload = $state(false);
  let busy = $state(false);
  let error = $state("");
  let invalid = $state<"seller" | "bags" | "price" | "shipping" | "tax" | null>(null);
  let confirmDelete = $state<number | null>(null);
  let formEl = $state<HTMLFormElement>();
  let subsListEl = $state<HTMLUListElement>();
  let addSubBtn = $state<HTMLButtonElement>();
  let cancelEditBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let toggleEndedBtn = $state<HTMLButtonElement>();
  let showAllOrders = $state(false);
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  let showEnded = $state(false);
  const current = $derived(subscriptions.filter((s) => !s.ended));
  const ended = $derived(subscriptions.filter((s) => s.ended));
  const shownSubs = $derived(showEnded ? [...current, ...ended] : current);
  const shownOrders = $derived(showAllOrders ? orders : orders.slice(0, 12));

  const dirty = $derived(
    editing !== null &&
      ((draft.seller ?? "") !== (initialDraft.seller ?? "") ||
        draft.name !== initialDraft.name ||
        draft.bags !== initialDraft.bags ||
        draft.price !== initialDraft.price ||
        draft.shipping !== initialDraft.shipping ||
        draft.tax !== initialDraft.tax),
  );

  $effect(() => {
    if (!dirty) pendingDiscard = null;
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload));

  const title = (sub: SubscriptionView) => (sub.name ? `${sub.seller} ${sub.name}` : sub.seller);

  function billing(sub: SubscriptionView) {
    const extras = [
      sub.shipping_cents && `${formatMoney(sub.shipping_cents, { whole: true })} shipping`,
      sub.tax_cents && `${formatMoney(sub.tax_cents, { whole: true })} tax`,
    ].filter(Boolean);
    return `${sub.bags_per_box} ${sub.bags_per_box === 1 ? "bag" : "bags"} per box, ${formatMoney(sub.price_cents, { whole: true })}${extras.length ? " plus " + extras.join(" and ") : " all-in"}`;
  }

  function openEdit(sub: SubscriptionView | null) {
    error = "";
    invalid = null;
    confirmDelete = null;
    pendingDiscard = null;
    allowUnload = false;
    editing = sub ? sub.id : "new";
    const next: Draft = sub
      ? {
          seller: sub.seller,
          name: sub.name ?? "",
          bags: String(sub.bags_per_box),
          price: moneyInput(sub.price_cents),
          shipping: moneyInput(sub.shipping_cents || null),
          tax: moneyInput(sub.tax_cents || null),
        }
      : { ...blank };
    draft = { ...next };
    initialDraft = { ...next };
    void focusFirstAfterTick(() => formEl);
  }

  function edit(sub: SubscriptionView | null) {
    const target = sub ? sub.id : "new";
    if (dirty && editing !== target) {
      confirmDelete = null;
      pendingDiscard = { kind: "edit", sub };
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    openEdit(sub);
  }

  function closeEdit() {
    const prev = editing;
    editing = null;
    pendingDiscard = null;
    error = "";
    invalid = null;
    void restoreFocus(
      () => (prev === "new" ? addSubBtn : typeof prev === "number" ? subsListEl?.querySelector<HTMLElement>(`[data-sub-edit="${prev}"]`) : null),
      () => addSubBtn,
    );
  }

  function cancelEdit() {
    if (dirty) {
      pendingDiscard = { kind: "cancel" };
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    closeEdit();
  }

  function toggleEnded() {
    if (showEnded && ended.some((s) => s.id === editing)) {
      if (dirty) {
        pendingDiscard = { kind: "toggleEnded" };
        void focusAfterTick(() => keepEditingBtn);
        return;
      }
      editing = null;
      error = "";
      invalid = null;
    }
    showEnded = !showEnded;
    if (!showEnded && ended.some((s) => s.id === confirmDelete)) confirmDelete = null;
  }

  function confirmDiscardAction() {
    const action = pendingDiscard;
    if (!action) return;
    pendingDiscard = null;
    if (action.kind === "cancel") {
      closeEdit();
    } else if (action.kind === "edit") {
      openEdit(action.sub);
    } else {
      editing = null;
      error = "";
      invalid = null;
      showEnded = false;
      if (ended.some((s) => s.id === confirmDelete)) confirmDelete = null;
      void restoreFocus(() => toggleEndedBtn, () => addSubBtn);
    }
  }

  function dismissDiscard() {
    const action = pendingDiscard;
    pendingDiscard = null;
    if (!action) return;
    if (action.kind === "cancel") {
      void restoreFocus(() => cancelEditBtn, () => formEl);
    } else if (action.kind === "edit") {
      const sub = action.sub;
      void restoreFocus(
        () => (sub ? subsListEl?.querySelector<HTMLElement>(`[data-sub-edit="${sub.id}"]`) : addSubBtn),
        () => cancelEditBtn ?? addSubBtn,
      );
    } else {
      void restoreFocus(() => toggleEndedBtn, () => cancelEditBtn ?? addSubBtn);
    }
  }

  function requestDelete(id: number) {
    confirmDelete = id;
    void focusAfterTick(() => subsListEl?.querySelector<HTMLElement>(`[data-confirm-keep="${id}"]`));
  }

  function cancelDelete(id: number) {
    if (busy) return;
    confirmDelete = null;
    void restoreFocus(() => subsListEl?.querySelector<HTMLElement>(`[data-remove-sub="${id}"]`));
  }

  function onConfirmKeydown(event: KeyboardEvent, id: number) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    void cancelDelete(id);
  }

  async function run(work: () => Promise<{ error?: { message: string } }>, message: string) {
    busy = true;
    error = "";
    const res = await work();
    busy = false;
    if (res.error) {
      error = res.error.message;
      return;
    }
    pendingDiscard = null;
    allowUnload = true;
    reloadWithToast({ message });
  }

  function fail(field: NonNullable<typeof invalid>, message: string) {
    invalid = field;
    error = message;
    (field === "seller" ? formEl?.querySelector("input") : document.getElementById(`sub-${field}`))?.focus();
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const seller = draft.seller?.trim();
    const bags = Number(draft.bags);
    const [price, shipping, tax] = [draft.price, draft.shipping, draft.tax].map(parseMoney);
    if (!seller) return fail("seller", "Name the seller you subscribe to.");
    if (!Number.isInteger(bags) || bags < 1 || bags > 50) return fail("bags", "Bags per box needs to be a whole number from 1 to 50.");
    if (price === null) return fail("price", "Enter the price of one box.");
    if (price === undefined) return fail("price", "Box price needs to be an amount like 32 or 32.50, with no minus sign.");
    if (shipping === undefined) return fail("shipping", "Shipping needs to be an amount like 6 or 6.50.");
    if (tax === undefined) return fail("tax", "Tax needs to be an amount like 2 or 2.40.");
    invalid = null;
    const fields = { seller, name: draft.name.trim(), bags_per_box: bags, price_cents: price, shipping_cents: shipping ?? 0, tax_cents: tax ?? 0 };
    const id = editing;
    void run(
      () => (id === "new" ? actions.pricing.createSubscription({ ...fields, active: true }) : actions.pricing.updateSubscription({ id: id!, ...fields })),
      id === "new" ? `Added ${seller}.` : "Saved. Future boxes use the new price.",
    );
  }
</script>

<section class="settings-section">
  <h2>Price tracking</h2>
  <div class="mb-4 flex gap-3 rounded-md border-2 border-accent/60 bg-accent/8 px-4 py-4 font-ui text-ink sm:px-5">
    <span class="mt-0.5 text-accent"><Icon name="currency-dollar" size={22} /></span>
    <div>
      <p class="m-0 text-panel font-semibold">Price tracking is optional and off by default.</p>
      <p class="mt-1.5 mb-0 max-w-[62ch] text-ui text-pretty">
        Until you turn on Track prices below, Off Roast shows no cost per bag and no spending in Stats or Rewind. Turning it off again hides costs and spending but keeps every price and order you entered.
      </p>
    </div>
  </div>
  <SettingToggles
    items={[
      {
        key: "price_tracking",
        title: "Track prices",
        hint: "Cost per 100g on each bag, plus spending in Stats and Rewind.",
        on: tracking,
      },
    ]}
    onchange={(_, on) => (tracking = on)}
  />
</section>

{#if tracking}<section class="settings-section">
  <h2>Subscriptions</h2>
  <p class="settings-intro">Fills in a box’s price when you add a bag from it. Price changes only affect future boxes.</p>
  <ul bind:this={subsListEl} class="settings-panel">
    {#each shownSubs as sub (sub.id)}<li class="settings-row settings-row-wrap">
        {#if editing === sub.id}{@render form()}{:else}
          <div class="settings-row-text">
            <span class="settings-row-title">
              {title(sub)}{#if !sub.active}<span class="muted font-normal">, {sub.ended ? "ended" : "paused"}</span>{/if}
            </span>
            <span class="settings-row-hint">{billing(sub)}</span>
            {#if sub.boxes.length > 0}<span class="mt-1 flex flex-wrap gap-x-4 text-label">
                {#each sub.boxes.slice(0, 6) as box (box.id)}<a
                    href={route(`/orders/${box.id}`)}
                    title={box.summary}
                    class="inline-flex min-h-7 items-center text-ink pointer-coarse:min-h-11"
                  >
                    {box.label.replace(/^.*, /, "")}{box.open ? " (open)" : ""}
                  </a>{/each}
              </span>{/if}
          </div>
          <div
            class="settings-row-control max-w-full flex-wrap justify-end"
            role={confirmDelete === sub.id ? "group" : undefined}
            aria-labelledby={confirmDelete === sub.id ? `confirm-remove-${sub.id}` : undefined}
          >
            {#if confirmDelete === sub.id}
              <span id={`confirm-remove-${sub.id}`} class="text-ui text-muted">Remove {title(sub)}?</span>
              <button
                type="button"
                class="btn btn-small btn-danger"
                disabled={busy}
                aria-describedby={`confirm-remove-${sub.id}`}
                onclick={() => run(() => actions.pricing.deleteSubscription({ id: sub.id }), `Removed ${title(sub)}.`)}
                onkeydown={(e) => onConfirmKeydown(e, sub.id)}
              >
                {busy ? "Removing…" : "Yes, remove"}
              </button>
              <button
                type="button"
                class="btn btn-small btn-quiet"
                disabled={busy}
                data-confirm-keep={sub.id}
                aria-describedby={`confirm-remove-${sub.id}`}
                onclick={() => cancelDelete(sub.id)}
                onkeydown={(e) => onConfirmKeydown(e, sub.id)}
              >
                Keep
              </button>
            {:else}
              <RowActionButton label="Edit" context={title(sub)} data-sub-edit={sub.id} disabled={busy} onclick={() => edit(sub)} />
              <RowActionButton
                label={sub.active ? "Pause" : "Resume"}
                context={title(sub)}
                class="row-action min-w-[4.75rem] justify-center"
                disabled={busy}
                onclick={() => {
                  confirmDelete = null;
                  void run(() => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }), sub.active ? `Paused ${title(sub)}.` : `Resumed ${title(sub)}.`);
                }}
              />
              {#if !sub.ended}<RowActionButton
                  label="End"
                  context={title(sub)}
                  disabled={busy}
                  onclick={() => {
                    confirmDelete = null;
                    void run(() => actions.pricing.updateSubscription({ id: sub.id, ended: true }), `Ended ${title(sub)}.`);
                  }}
                />{/if}
              {#if sub.boxes.length === 0}
                <RowActionButton label="Remove" context={title(sub)} disabled={busy} data-remove-sub={sub.id} onclick={() => requestDelete(sub.id)} />
              {:else if shownSubs.some((s) => s.boxes.length === 0 && s.id !== editing)}
                <span class="row-action invisible" aria-hidden="true">Remove</span>
              {/if}
            {/if}
          </div>
        {/if}
      </li>{/each}
    <li class="settings-row settings-row-wrap">
      {#if editing === "new"}{@render form()}{:else}
        <div class="settings-row-text">
          <span class="settings-row-hint">{current.length ? "Subscribe somewhere else too?" : "No current subscriptions."}</span>
        </div>
        <div class="settings-row-control">
          <button bind:this={addSubBtn} type="button" class="btn btn-small" onclick={() => edit(null)}>Add subscription</button>
        </div>
      {/if}
    </li>
  </ul>
  {#if ended.length > 0}<button
      bind:this={toggleEndedBtn}
      type="button"
      class="row-action mt-2"
      onclick={toggleEnded}
    >
      {showEnded ? "Hide ended" : `Show ended (${ended.length})`}
    </button>{/if}
  {#if error && editing === null}<p class="note note-error mt-2" role="alert">{error}</p>{/if}
</section>

<section class="settings-section">
  <h2>Orders</h2>
  <p class="settings-intro">Start an order from the Order field when you add a bag.</p>
  {#if orders.length === 0}<p class="muted font-ui text-ui">No orders yet.</p>{:else}
    <ul class="settings-panel">
      {#each shownOrders as o (o.id)}<li class="border-line [&+li]:border-t">
          <a href={route(`/orders/${o.id}`)} class="settings-row group no-underline hover:bg-sunken">
            <span class="settings-row-text">
              <span class="settings-row-title underline decoration-[1px] underline-offset-[0.18em] group-hover:decoration-2">{o.label}</span>
              <span class="settings-row-hint">{o.summary}{o.open && o.bags > 0 ? ", open" : ""}{o.bags === 0 ? ", still counts as spending" : ""}</span>
            </span>
          </a>
        </li>{/each}
    </ul>
    {#if orders.length > 12}<button type="button" class="row-action mt-2" onclick={() => (showAllOrders = !showAllOrders)}>
        {showAllOrders ? "Show fewer" : `Show all ${orders.length}`}
      </button>{/if}
  {/if}
</section>{/if}

{#snippet form()}
  <form bind:this={formEl} class="grid w-full gap-3" onsubmit={save} novalidate>
    <div class="grid gap-3 min-[420px]:grid-cols-[minmax(0,1fr)_8rem]">
      <Picker
        label="Seller"
        options={sellerOptions}
        placeholder="Shoebox, Airworks…"
        required
        invalid={Boolean(error) && invalid === "seller"}
        describedBy={Boolean(error) && invalid === "seller" ? errorId : undefined}
        bind:value={draft.seller}
      />
      <label class="stack min-[420px]:col-span-2 min-[420px]:row-start-2">
        Name
        <input class="field" maxlength="40" bind:value={draft.name} placeholder="Optional, such as Decaf" />
      </label>
      <label class="stack">
        Bags per box
        <input id="sub-bags" class="field" inputmode="numeric" bind:value={draft.bags} {...fieldErrorAttrs(Boolean(error) && invalid === "bags", errorId)} />
      </label>
    </div>
    <div class="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3">
      <label class="stack col-span-full min-[420px]:col-span-1">
        Box price ($)
        <input id="sub-price" class="field" inputmode="decimal" bind:value={draft.price} {...fieldErrorAttrs(Boolean(error) && invalid === "price", errorId)} />
      </label>
      <label class="stack">
        Shipping ($)
        <input id="sub-shipping" class="field" inputmode="decimal" bind:value={draft.shipping} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "shipping", errorId)} />
      </label>
      <label class="stack">
        Tax ($)
        <input id="sub-tax" class="field" inputmode="decimal" bind:value={draft.tax} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "tax", errorId)} />
      </label>
    </div>
    {#if error}<FormError id={errorId} message={error} />{:else}<small class="muted">Leave shipping and tax empty if the box price is all-in.</small>{/if}
    {#if pendingDiscard}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="flex flex-wrap items-center gap-2 font-ui text-ui"
        role="group"
        aria-labelledby="sub-discard-label"
        onkeydown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            dismissDiscard();
          }
        }}
      >
        <span id="sub-discard-label" class="text-muted">Discard unsaved changes?</span>
        <button type="button" class="btn btn-small btn-danger" disabled={busy} onclick={confirmDiscardAction}>Discard</button>
        <button bind:this={keepEditingBtn} type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={dismissDiscard}>Keep editing</button>
      </div>
    {:else}
      <div class="flex gap-2">
        <button type="submit" class="btn btn-small" disabled={busy}>{busy ? "Saving…" : editing === "new" ? "Add subscription" : "Save"}</button>
        <button bind:this={cancelEditBtn} type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={cancelEdit}>Cancel</button>
      </div>
    {/if}
  </form>
{/snippet}
