<script lang="ts">
  import { untrack } from "svelte";
  import { actions, navigate, onNavFailed, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast, reloadWithToast, showToast } from "../../lib/toast";
  import { formatDate, formatGrams, plural } from "../../lib/ui";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import {
    currencySymbol,
    DEFAULT_CURRENCY,
    formatMoney,
    moneyInput,
    moneyInputMode,
    safeOrderReturnPath,
    validateMoneyField,
    validateOrderMoney,
  } from "../../shared/cost";
  import type { OrderView, UnlinkedBag } from "../../lib/db/pricing";
  import Picker from "../bags/Picker.svelte";
  import DateInput from "../DateInput.svelte";
  import DiscardConfirm from "../DiscardConfirm.svelte";
  import FormError from "../FormError.svelte";
  import Icon from "../Icon.svelte";
  import LiveStatus from "../LiveStatus.svelte";
  import RowActionButton from "../RowActionButton.svelte";

  const errorId = "order-error";
  const bagErrorId = "order-bag-error";
  const attachPriceId = "order-attach-item-price";

  let {
    order,
    sellers = [],
    unlinkedBags = [],
    today,
    returnTo,
    currency = DEFAULT_CURRENCY,
  }: {
    order: OrderView | null;
    sellers?: string[];
    unlinkedBags?: UnlinkedBag[];
    today: string;
    returnTo?: string;
    currency?: string;
  } = $props();
  const sym = $derived(currencySymbol(currency));
  const inputMode = $derived(moneyInputMode(currency));

  let currentOrder = $state(untrack(() => order));
  let availableBags = $state(untrack(() => unlinkedBags));
  let selectedBagId = $state("");
  let attachItemPrice = $state("");
  let attachPriceInvalid = $state(false);
  let confirmSplitFallback = $state(false);
  let bagBusy = $state(false);
  let bagError = $state("");
  $effect(() => {
    currentOrder = order;
  });
  $effect(() => {
    availableBags = unlinkedBags;
  });

  type Draft = { seller: string | null; date: string; total: string; items: string; shipping: string; tax: string; discount: string; note: string };
  const emptyDraft: Draft = { seller: null, date: "", total: "", items: "", shipping: "", tax: "", discount: "", note: "" };

  let editing = $state(false);
  let busy = $state(false);
  let error = $state("");
  let invalid = $state<string | null>(null);
  let confirmDelete = $state(false);
  let confirmDiscard = $state(false);
  let allowUnload = $state(false);
  let deleted = $state(false);
  let deleteNavFailed = $state(false);
  let draft = $state<Draft>({ ...emptyDraft });
  let initialDraft = $state<Draft>({ ...emptyDraft });
  let editOrderBtn = $state<HTMLButtonElement>();
  let editFormEl = $state<HTMLFormElement>();
  let cancelBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let deleteOrderBtn = $state<HTMLButtonElement>();
  let keepDeleteBtn = $state<HTMLButtonElement>();
  let leaveLink = $state<HTMLAnchorElement>();
  const returnPath = $derived(safeOrderReturnPath(returnTo));
  const returnLabel = $derived.by(() => {
    if (returnPath.startsWith("/bags/")) {
      const match = /^\/bags\/(\d+)(?:[/?#]|$)/.exec(returnPath);
      const bagId = match ? Number(match[1]) : null;
      const bag = bagId ? currentOrder?.bags.find((b) => b.id === bagId) : null;
      return bag?.name ?? "Back to bag";
    }
    return returnPath.startsWith("/settings/prices") ? "Prices" : "Settings";
  });
  let bagsEl = $state<HTMLElement>();
  let attachSelect = $state<HTMLSelectElement>();
  let attachPriceInput = $state<HTMLInputElement>();
  let cancelSplitFallbackBtn = $state<HTMLButtonElement>();
  // The Workers types merge into Element, so a select no longer counts as an HTMLElement.
  const attachTarget = () => attachSelect as HTMLElement | undefined;
  let addBagLink = $state<HTMLAnchorElement>();
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  const sortedAvailableBags = $derived.by(() => {
    const orderTime = currentOrder?.ordered_on ? Date.parse(`${currentOrder.ordered_on}T00:00:00Z`) : Number.NaN;
    const distance = (iso: string | null) => {
      if (!iso || Number.isNaN(orderTime)) return Number.POSITIVE_INFINITY;
      const t = Date.parse(`${iso}T00:00:00Z`);
      return Number.isNaN(t) ? Number.POSITIVE_INFINITY : Math.abs(t - orderTime);
    };
    return [...availableBags].sort((a, b) => {
      const diff = distance(a.roast_date) - distance(b.roast_date);
      if (diff) return diff;
      const dateCmp = (b.roast_date ?? "").localeCompare(a.roast_date ?? "");
      if (dateCmp !== 0) return dateCmp;
      return b.id - a.id;
    });
  });

  const dirty = $derived(
    editing &&
      ((draft.seller ?? "") !== (initialDraft.seller ?? "") ||
        draft.date !== initialDraft.date ||
        draft.total !== initialDraft.total ||
        draft.items !== initialDraft.items ||
        draft.shipping !== initialDraft.shipping ||
        draft.tax !== initialDraft.tax ||
        draft.discount !== initialDraft.discount ||
        draft.note !== initialDraft.note),
  );

  $effect(() => {
    if (!dirty) confirmDiscard = false;
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload));

  $effect(() =>
    onNavFailed(() => {
      if (deleted) {
        busy = false;
        confirmDelete = false;
        confirmDiscard = false;
        editing = false;
        allowUnload = false;
        deleteNavFailed = true;
        void focusAfterTick(() => leaveLink);
        return;
      }
      if (busy) return;
      allowUnload = false;
    }),
  );

  function startEdit() {
    if (!currentOrder) return;
    const next: Draft = {
      seller: currentOrder.seller,
      date: currentOrder.ordered_on,
      total: moneyInput(currentOrder.total_cents, currency),
      items: moneyInput(currentOrder.items_cents, currency),
      shipping: moneyInput(currentOrder.shipping_cents || null, currency),
      tax: moneyInput(currentOrder.tax_cents || null, currency),
      discount: moneyInput(currentOrder.discount_cents || null, currency),
      note: currentOrder.note ?? "",
    };
    draft = { ...next };
    initialDraft = { ...next };
    error = "";
    invalid = null;
    confirmDelete = false;
    confirmDiscard = false;
    allowUnload = false;
    editing = true;
    void focusFirstAfterTick(() => editFormEl);
  }

  function closeEdit() {
    if (busy) return;
    confirmDiscard = false;
    editing = false;
    void restoreFocus(() => editOrderBtn);
  }

  function cancelEdit() {
    if (busy) return;
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      confirmDelete = false;
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    closeEdit();
  }

  function dismissDiscard() {
    if (busy) return;
    confirmDiscard = false;
    void restoreFocus(() => cancelBtn);
  }

  function startDelete() {
    if (busy) return;
    confirmDiscard = false;
    confirmDelete = true;
    void focusAfterTick(() => keepDeleteBtn);
  }

  function cancelDelete() {
    if (busy) return;
    confirmDelete = false;
    void restoreFocus(() => deleteOrderBtn);
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!currentOrder || busy) return;
    const fail = (field: string, message: string) => {
      invalid = field;
      error = message;
      document.getElementById(`order-${field}`)?.focus();
    };
    if (!draft.date) {
      return fail("date", currentOrder.box ? "Pick the box month." : "Pick the order date.");
    }
    const money = validateOrderMoney(
      { total: draft.total, items: draft.items, shipping: draft.shipping, tax: draft.tax, discount: draft.discount },
      currency,
    );
    if (!money.ok) {
      const { field, message } = money.firstError;
      return fail(field === "parts" ? "shipping" : field, message);
    }
    const selectHadFocus = document.activeElement === attachTarget();
    busy = true;
    error = "";
    invalid = null;
    const res = await actions.pricing.updateOrder({
      id: currentOrder.id,
      seller: currentOrder.box ? undefined : draft.seller?.trim() || null,
      ordered_on: draft.date,
      ...money.values,
      note: draft.note,
    });
    busy = false;
    if (res.error) {
      error = res.error.message;
      if (selectHadFocus && document.activeElement === document.body) void restoreFocus(attachTarget, () => addBagLink ?? editOrderBtn);
      return;
    }
    confirmDiscard = false;
    allowUnload = true;
    reloadWithToast({ message: "Order saved." });
  }

  async function remove() {
    if (!currentOrder || busy) return;
    const selectHadFocus = document.activeElement === attachTarget();
    busy = true;
    let succeeded = false;
    try {
      const res = await actions.pricing.deleteOrder({ id: currentOrder.id });
      if (res.error) {
        error = res.error.message;
        if (selectHadFocus && document.activeElement === document.body) void restoreFocus(attachTarget, () => addBagLink ?? editOrderBtn);
        return;
      }
      succeeded = true;
      deleted = true;
      confirmDiscard = false;
      allowUnload = true;
      queueToast({ message: "Order deleted. Its bags no longer have a price." });
      navigate(returnPath);
    } finally {
      if (!succeeded) busy = false;
    }
  }

  function handleAttachBagChange() {
    confirmSplitFallback = false;
    bagError = "";
    attachPriceInvalid = false;
    attachItemPrice = "";
  }

  function handleAttachPriceInput() {
    if (bagError) bagError = "";
    if (attachPriceInvalid) attachPriceInvalid = false;
    if (confirmSplitFallback) {
      const parsed = validateMoneyField(attachItemPrice, {
        label: "Item price",
        currency,
        example: { decimal: "22 or 22.50", whole: "2200" },
      });
      if (parsed.ok && parsed.value !== null) confirmSplitFallback = false;
    }
  }

  function handleAttachPriceKeydown(event: KeyboardEvent) {
    if (event.key === "Enter") {
      event.preventDefault();
      void attachBag();
    }
  }

  function dismissSplitFallback() {
    if (busy || bagBusy) return;
    confirmSplitFallback = false;
    void restoreFocus(() => attachPriceInput, attachTarget);
  }

  function handleSplitConfirmKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      dismissSplitFallback();
    }
  }

  async function unlinkBag(bag: OrderView["bags"][number]) {
    if (!currentOrder || bagBusy || busy) return;
    const index = currentOrder.bags.findIndex((b) => b.id === bag.id);
    const selectHadFocus = document.activeElement === attachTarget();
    bagBusy = true;
    bagError = "";
    attachPriceInvalid = false;
    confirmSplitFallback = false;
    const res = await actions.bags.update({ id: bag.id, order: { kind: "none" }, item_cents: null });
    if (res.error) {
      bagBusy = false;
      bagError = res.error.message;
      if (selectHadFocus && document.activeElement === document.body) void restoreFocus(attachTarget, () => addBagLink ?? editOrderBtn);
      return;
    }
    const refreshed = actions.pricing.getOrder ? await actions.pricing.getOrder({ id: currentOrder.id }) : null;
    bagBusy = false;
    if (refreshed && "data" in refreshed && refreshed.data) {
      currentOrder = refreshed.data;
      if (!availableBags.some((b) => b.id === bag.id)) {
        availableBags = [
          { id: bag.id, name: bag.name, roaster: bag.roaster, amount_g: bag.amount_g, roast_date: bag.roast_date },
          ...availableBags,
        ];
      }
      showToast(`Unlinked ${bag.name}.`);
      const next = currentOrder.bags[index] ?? currentOrder.bags[index - 1];
      void restoreFocus(
        () => (next ? bagsEl?.querySelector<HTMLElement>(`[data-unlink="${next.id}"]`) : null),
        () => addBagLink ?? editOrderBtn,
      );
      return;
    }
    reloadWithToast({ message: `Unlinked ${bag.name}.` });
  }

  async function attachBag(confirmWeightSplit = false) {
    const bagId = Number(selectedBagId);
    if (!currentOrder || !Number.isInteger(bagId) || bagId <= 0 || bagBusy || busy) return;
    const item = validateMoneyField(attachItemPrice, {
      label: "Item price",
      currency,
      example: { decimal: "22 or 22.50", whole: "2200" },
    });
    if (!item.ok) {
      bagError = item.error;
      attachPriceInvalid = true;
      confirmSplitFallback = false;
      attachPriceInput?.focus();
      return;
    }
    const wasItemPrice = currentOrder.split === "item price";
    if (wasItemPrice && item.value === null && !confirmWeightSplit) {
      bagError = "";
      attachPriceInvalid = false;
      confirmSplitFallback = true;
      void focusAfterTick(() => cancelSplitFallbackBtn);
      return;
    }
    const picked = availableBags.find((b) => b.id === bagId);
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && active !== document.body ? active : null;
    bagBusy = true;
    bagError = "";
    attachPriceInvalid = false;
    if (!confirmWeightSplit) confirmSplitFallback = false;
    const res = await actions.bags.update({ id: bagId, order: { kind: "existing", id: currentOrder.id }, item_cents: item.value });
    if (res.error) {
      bagBusy = false;
      bagError = res.error.message;
      if (document.activeElement === document.body) {
        void restoreFocus(trigger, () => attachPriceInput ?? attachTarget() ?? addBagLink ?? editOrderBtn);
      }
      return;
    }
    const refreshed = actions.pricing.getOrder ? await actions.pricing.getOrder({ id: currentOrder.id }) : null;
    bagBusy = false;
    const baseToast = picked ? `Added ${picked.name} to this order.` : "Added bag to this order.";
    if (refreshed && "data" in refreshed && refreshed.data) {
      const switchedToWeight = wasItemPrice && refreshed.data.split === "weight";
      currentOrder = refreshed.data;
      availableBags = availableBags.filter((b) => b.id !== bagId);
      selectedBagId = "";
      attachItemPrice = "";
      confirmSplitFallback = false;
      showToast(switchedToWeight ? `${baseToast} Order now splits by weight.` : baseToast);
      void restoreFocus(attachTarget, () => addBagLink ?? editOrderBtn);
      return;
    }
    confirmSplitFallback = false;
    const switchedToWeight = wasItemPrice && item.value === null;
    reloadWithToast({ message: switchedToWeight ? `${baseToast} Order now splits by weight.` : baseToast });
  }
</script>

{#if deleted && deleteNavFailed}
  <div class="max-w-3xl">
    <div class="page-head">
      <h1 class="page-title">Order deleted</h1>
    </div>
    <section class="grid gap-3 rounded-md border border-line bg-surface p-5 sm:p-6">
      <p class="m-0 font-ui text-ui text-muted">This order was deleted, but we couldn’t open the next page while offline.</p>
      <div>
        <a
          bind:this={leaveLink}
          class="btn btn-quiet no-underline"
          href={route(returnPath)}
          onclick={(e) => {
            e.preventDefault();
            navigate(returnPath);
          }}
        >
          {returnPath === "/settings/prices" ? "Go to Prices" : "Go back"}
        </a>
      </div>
    </section>
  </div>
{:else if currentOrder}
  <div class="max-w-3xl">
    <a href={route(returnPath)} class="row-action -ml-2.5 hidden gap-1 no-underline md:inline-flex">
      <Icon name="caret-left" size={16} />
      {returnLabel}
    </a>
    <div class="page-head">
      <div>
        <h1 class="page-title">{currentOrder.title}</h1>
        <p class="muted m-0 mt-1 font-ui text-ui">
          {currentOrder.box ? "Subscription box" : "One-off order"}, {formatDate(currentOrder.ordered_on)}
        </p>
      </div>
      {#if !editing}<button bind:this={editOrderBtn} type="button" class="btn btn-quiet btn-small" onclick={startEdit}>Edit order</button>{/if}
    </div>

    <section bind:this={bagsEl} class="mb-6 overflow-hidden rounded-md border border-line bg-surface font-ui">
      <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 pt-4 pb-2 sm:px-5">
        <h2 class="panel-heading">Bags</h2>
        <span class="muted text-label">
          {#if currentOrder.bags.length === 0}No bags{:else}{currentOrder.missing > 0 ? `${currentOrder.bags.length} of ${currentOrder.expected} bags added` : plural(currentOrder.bags.length, "bag")}, split by {currentOrder.split}{/if}
        </span>
      </div>
      {#if currentOrder.bags.length === 0}
        <p class="muted m-0 px-3 pb-4 text-ui sm:px-5">
          No bags in this order. It still counts as spending; delete it if it shouldn’t.
        </p>
      {:else}
        <div class="relative overflow-x-auto">
          <table class="w-full border-collapse text-ui">
            <thead>
              <tr class="text-left text-label text-muted">
                <th scope="col" class="py-2 pr-1.5 pl-3 font-normal max-sm:w-full sm:px-5">Coffee</th>
                <th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Weight</th>
                {#if currentOrder.split === "item price"}<th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Price</th>{/if}
                <th scope="col" class="px-0.5 py-2 text-right font-normal whitespace-nowrap min-[360px]:px-1 sm:px-2">Share</th>
                <th scope="col" class="px-0.5 py-2 text-right font-normal whitespace-nowrap min-[360px]:px-1 sm:px-2">Per 100g</th>
                <th scope="col" class="py-2 pr-3 pl-0.5 text-right font-normal min-[360px]:pl-1 sm:px-5"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {#each currentOrder.bags as bag (bag.id)}<tr class="border-t border-line">
                  <td class="py-2.5 pr-1.5 pl-3 align-top sm:px-5 sm:align-middle">
                    <a href={route(`/bags/${bag.id}`)} class="touch-link inline-block leading-snug font-medium wrap-anywhere text-ink sm:wrap-normal">{bag.name}</a>
                    {#if bag.roaster && bag.name !== bag.roaster}<span class="mt-0.5 block text-label leading-snug text-muted">{bag.roaster}</span>{/if}
                    <span class="mt-0.5 flex flex-wrap gap-x-1 text-label leading-snug text-muted sm:hidden">
                      <span class="whitespace-nowrap tabular-nums"><span class="sr-only">Weight{" "}</span>{formatGrams(bag.amount_g)}{#if currentOrder.split === "item price" && bag.item_cents !== null},{/if}</span>
                      {#if currentOrder.split === "item price" && bag.item_cents !== null}<span class="whitespace-nowrap">item<span class="sr-only">{" "}price</span> {formatMoney(bag.item_cents, { currency })}</span>{/if}
                    </span>
                  </td>
                  <td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell sm:align-middle">{formatGrams(bag.amount_g)}</td>
                  {#if currentOrder.split === "item price"}<td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell sm:align-middle">
                      {bag.item_cents === null ? "" : formatMoney(bag.item_cents, { currency })}
                    </td>{/if}
                  <td class="px-0.5 py-2.5 text-right align-top font-medium whitespace-nowrap min-[360px]:px-1 sm:px-2 sm:align-middle">{formatMoney(bag.cost_cents, { currency })}</td>
                  <td class="px-0.5 py-2.5 text-right align-top whitespace-nowrap text-muted min-[360px]:px-1 sm:px-2 sm:align-middle">
                    {bag.cost_per_100g_cents === null ? "" : formatMoney(bag.cost_per_100g_cents, { currency })}
                  </td>
                  <td class="py-2.5 pr-3 pl-0.5 text-right align-top min-[360px]:pl-1 sm:px-5 sm:align-middle">
                    <RowActionButton
                      label="Unlink"
                      context={bag.name}
                      class="row-action -my-1.5 -mr-1 px-1 pointer-coarse:-my-2.5 sm:my-0 sm:mr-0 sm:px-2.5"
                      data-unlink={bag.id}
                      aria-disabled={busy || bagBusy || undefined}
                      onclick={() => unlinkBag(bag)}
                    />
                  </td>
                </tr>{/each}
              {#if currentOrder.missing > 0}<tr class="border-t border-dashed border-line text-muted">
                  <td class="py-2.5 pr-1.5 pl-3 align-top sm:px-5 sm:align-middle">
                    {plural(currentOrder.missing, "bag")} not added yet
                    <span class="block text-label">Held back so the bags already added don’t look expensive.</span>
                  </td>
                  <td class="hidden sm:table-cell"></td>
                  {#if currentOrder.split === "item price"}<td class="hidden sm:table-cell"></td>{/if}
                  <td class="px-0.5 py-2.5 text-right align-top whitespace-nowrap min-[360px]:px-1 sm:px-2 sm:align-middle">{formatMoney(currentOrder.missing_cents, { currency })}</td>
                  <td class="px-0.5 py-2.5 min-[360px]:px-1 sm:px-2"></td>
                  <td class="py-2.5 pr-3 pl-0.5 min-[360px]:pl-1 sm:px-5"></td>
                </tr>{/if}
            </tbody>
          </table>
        </div>
      {/if}
      <LiveStatus
        id={bagErrorId}
        message={bagError}
        politeness="alert"
        visibility="visible"
        class="note note-error mx-5 mb-3 block empty:hidden"
      />
      {#if currentOrder.missing > 0 || !currentOrder.box}<div class="grid gap-3 border-t border-line px-5 py-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <a bind:this={addBagLink} href={route(`/add?order=${currentOrder.id}`)} class="inline-flex min-h-7 items-center text-ui pointer-coarse:min-h-11">Add a bag to this order</a>
            {#if availableBags.length > 0}
              <div class="flex max-w-full flex-wrap items-center gap-2">
                <select
                  bind:this={attachSelect}
                  class="field field-small w-auto max-w-full text-muted sm:max-w-[24rem]"
                  aria-label="Attach existing bag"
                  disabled={busy || bagBusy}
                  bind:value={selectedBagId}
                  onchange={handleAttachBagChange}
                >
                  <option value="">Attach existing bag…</option>
                  {#each sortedAvailableBags as bag (bag.id)}
                    <option value={String(bag.id)}>
                      {bag.name}{bag.roaster && bag.name !== bag.roaster ? ` — ${bag.roaster}` : ""} ({formatGrams(bag.amount_g)}, {formatDate(bag.roast_date)})
                    </option>
                  {/each}
                </select>
                {#if selectedBagId}
                  <div class="flex items-center gap-1.5">
                    <label for={attachPriceId} class="text-label whitespace-nowrap text-muted">Item price ({sym})</label>
                    <input
                      id={attachPriceId}
                      bind:this={attachPriceInput}
                      class="field field-small w-24 tabular-nums placeholder:normal-nums"
                      inputmode={inputMode}
                      readonly={busy || bagBusy}
                      aria-disabled={busy || bagBusy || undefined}
                      placeholder="Optional"
                      bind:value={attachItemPrice}
                      oninput={handleAttachPriceInput}
                      onkeydown={handleAttachPriceKeydown}
                      {...fieldErrorAttrs(attachPriceInvalid, bagErrorId)}
                    />
                  </div>
                {/if}
                <button type="button" class="btn btn-small btn-quiet" aria-disabled={busy || bagBusy || !selectedBagId || undefined} onclick={() => attachBag()}>Attach</button>
              </div>
            {/if}
          </div>
          {#if confirmSplitFallback}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <div
              class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-sunken px-3 py-2.5 text-ui max-sm:flex-col max-sm:items-stretch"
              role="group"
              aria-labelledby="attach-split-confirm-label"
              onkeydown={handleSplitConfirmKeydown}
            >
              <span id="attach-split-confirm-label" class="text-ink">
                Attaching without a price will switch all bags in this order to weight splitting.
              </span>
              <span class="flex flex-wrap items-stretch gap-2">
                <button
                  type="button"
                  class="btn btn-small max-sm:flex-1"
                  aria-disabled={busy || bagBusy || undefined}
                  onclick={() => attachBag(true)}
                >Attach &amp; split by weight</button>
                <button
                  bind:this={cancelSplitFallbackBtn}
                  type="button"
                  class="btn btn-small btn-quiet max-sm:flex-1"
                  aria-disabled={busy || bagBusy || undefined}
                  onclick={dismissSplitFallback}
                >Enter price</button>
              </span>
            </div>
          {/if}
        </div>{/if}
    </section>

    {#if editing}
      <form bind:this={editFormEl} class="mb-6 grid gap-3 rounded-md border border-line bg-surface px-5 py-4" onsubmit={save} novalidate>
        <h2 class="panel-heading">Edit order</h2>
        <div class="grid gap-3 *:min-w-0 sm:grid-cols-2">
          {#if !currentOrder.box}<Picker label="Seller" options={sellerOptions} placeholder="Shop or roaster you paid" openOnFocus={false} bind:value={draft.seller} />{/if}
          <label class="stack">
            {currentOrder.box ? "Box month" : "Order date"}
            <DateInput
              id="order-date"
              class="field pr-2"
              max={today}
              bind:value={draft.date}
              {...fieldErrorAttrs(Boolean(error) && invalid === "date", errorId)}
            />
          </label>
        </div>
        <div class="grid grid-cols-2 gap-3 *:min-w-0 sm:grid-cols-5">
          <label class="stack">
            Total ({sym})
            <input id="order-total" class="field" inputmode={inputMode} bind:value={draft.total} {...fieldErrorAttrs(Boolean(error) && invalid === "total", errorId)} />
          </label>
          <label class="stack">
            Items ({sym})
            <input id="order-items" class="field" inputmode={inputMode} bind:value={draft.items} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "items", errorId)} />
          </label>
          <label class="stack">
            Shipping ({sym})
            <input id="order-shipping" class="field" inputmode={inputMode} bind:value={draft.shipping} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "shipping", errorId)} />
          </label>
          <label class="stack">
            Tax ({sym})
            <input id="order-tax" class="field" inputmode={inputMode} bind:value={draft.tax} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "tax", errorId)} />
          </label>
          <label class="stack">
            Discount ({sym})
            <input id="order-discount" class="field" inputmode={inputMode} bind:value={draft.discount} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "discount", errorId)} />
          </label>
        </div>
        <small class="muted">The total is what your card was charged. Any gap shows as other fees.</small>
        <label class="stack">
          Note
          <input class="field" bind:value={draft.note} placeholder="Optional" />
        </label>
        <FormError id={errorId} message={error} />
        <div class="flex flex-wrap items-center justify-between gap-3">
          {#if confirmDiscard}
            <DiscardConfirm
              labelId="order-discard-label"
              disabled={busy}
              onDiscard={closeEdit}
              onKeepEditing={dismissDiscard}
              bind:keepEditingBtn
            />
          {:else}
            <div class="flex gap-2">
              <button type="submit" class="btn" aria-disabled={busy || undefined}>{busy ? "Saving…" : "Save order"}</button>
              <button bind:this={cancelBtn} type="button" class="btn btn-quiet" aria-disabled={busy || undefined} onclick={cancelEdit}>Cancel</button>
            </div>
          {/if}
          {#if confirmDelete}
            <span class="flex items-center gap-2 font-ui text-ui">
              Delete this order?
              <button type="button" class="btn btn-danger" aria-disabled={busy || undefined} onclick={remove}>Delete</button>
              <button bind:this={keepDeleteBtn} type="button" class="btn btn-quiet" aria-disabled={busy || undefined} onclick={cancelDelete}>Keep</button>
            </span>
          {:else}
            <button bind:this={deleteOrderBtn} type="button" class="btn btn-danger" aria-disabled={busy || undefined} onclick={startDelete}>Delete order</button>
          {/if}
        </div>
      </form>
    {:else}
      <section class="mb-6 rounded-md border border-line bg-surface px-5 py-4 font-ui">
        <h2 class="panel-heading mb-3">Charges</h2>
        <dl class="m-0 grid gap-1.5 text-ui">
          {#each currentOrder.lines as line (line.label)}<div class={["flex justify-between gap-4", line.muted && "text-muted"]}>
              <dt>{line.label}</dt>
              <dd class="m-0">{line.cents < 0 ? "−" + formatMoney(-line.cents, { currency }) : formatMoney(line.cents, { currency })}</dd>
            </div>{/each}
          <div class="mt-1 flex justify-between gap-4 border-t border-line pt-2 font-semibold">
            <dt>Total charged</dt>
            <dd class="m-0">{formatMoney(currentOrder.total_cents, { currency })}</dd>
          </div>
        </dl>
        {#if currentOrder.note}<p class="muted m-0 mt-3 text-label">{currentOrder.note}</p>{/if}
      </section>
    {/if}
  </div>
{:else}
  <div class="page-head">
    <h1 class="page-title">Order not found</h1>
    <a href={route("/settings/prices")}>Prices</a>
  </div>
{/if}
