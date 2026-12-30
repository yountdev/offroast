<script lang="ts">
  import { actions, NETWORK_ERROR, navigate, refresh, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast, reloadWithToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import {
    CURRENCIES,
    currencyDecimals,
    currencyOptionLabel,
    currencySymbol,
    DEFAULT_CURRENCY,
    formatMoney,
    formatOrderSummary,
    isCurrencyCode,
    moneyInput,
    orderPartsError,
    parseMoney,
    type CurrencyCode,
  } from "../../shared/cost";
  import { localToday } from "../../shared/dates";
  import type { CompactSubscriptionView, OrderListItem, SubscriptionView } from "../../lib/db/pricing";
  import type { OrdersCursor } from "../../shared/schemas";
  import Picker from "../bags/Picker.svelte";
  import DateInput from "../DateInput.svelte";
  import DiscardConfirm from "../DiscardConfirm.svelte";
  import FieldStatus from "../FieldStatus.svelte";
  import FormError from "../FormError.svelte";
  import Icon from "../Icon.svelte";
  import LiveStatus from "../LiveStatus.svelte";
  import RowActionButton from "../RowActionButton.svelte";
  import SearchField from "../SearchField.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import { untrack } from "svelte";

  const errorId = "sub-error";
  const orderErrorId = "new-order-error";

  type PricesSubscription = CompactSubscriptionView | SubscriptionView;

  let {
    subscriptions,
    orders,
    subscriptionBoxes = [],
    hasMoreOrders = false,
    nextOrdersCursor = null,
    sellers,
    tracking: trackingInitial,
    currency: currencyInitial = DEFAULT_CURRENCY,
    today = localToday(),
    initialSeller = "",
  }: {
    subscriptions: PricesSubscription[];
    orders: OrderListItem[];
    subscriptionBoxes?: OrderListItem[];
    hasMoreOrders?: boolean;
    nextOrdersCursor?: OrdersCursor | null;
    sellers: string[];
    tracking: boolean;
    currency?: CurrencyCode;
    today?: string;
    initialSeller?: string;
  } = $props();
  const hydrated = untrack(() => trackingInitial);
  let tracking = $state(untrack(() => trackingInitial));
  let currency = $state<CurrencyCode>(untrack(() => currencyInitial));
  let currencyStatus = $state<"idle" | "saving" | "saved" | "error">("idle");
  let currencyError = $state("");
  let currencyTimer: ReturnType<typeof setTimeout> | undefined;
  const sym = $derived(currencySymbol(currency));
  const zeroDecimal = $derived(currencyDecimals(currency) === 0);
  const moneyInputMode = $derived(zeroDecimal ? "numeric" : "decimal");

  type Draft = { seller: string | null; name: string; bags: string; price: string; shipping: string; tax: string };
  type Form = "sub" | "order";
  type PendingDiscard = { at: Form; message: string; proceed: () => void; back: () => HTMLElement | null | undefined };
  const blank: Draft = { seller: null, name: "", bags: "2", price: "", shipping: "", tax: "" };
  let editing = $state<number | "new" | null>(null);
  let draft = $state<Draft>({ ...blank });
  let initialDraft = $state<Draft>({ ...blank });
  let pending = $state<PendingDiscard | null>(null);
  let allowUnload = $state(false);
  let busy = $state(false);
  let error = $state("");
  let invalid = $state<"seller" | "bags" | "price" | "shipping" | "tax" | null>(null);
  let confirmDelete = $state<number | null>(null);
  let openMenu = $state<number | null>(null);
  let formEl = $state<HTMLFormElement>();
  let subsListEl = $state<HTMLUListElement>();
  let addSubBtn = $state<HTMLButtonElement>();
  let cancelEditBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let toggleEndedBtn = $state<HTMLButtonElement>();

  type OrderDraft = { seller: string | null; date: string; total: string; shipping: string; tax: string; discount: string; note: string };
  let creatingOrder = $state(false);
  let orderBusy = $state(false);
  let orderError = $state("");
  let orderInvalid = $state<"date" | "total" | "shipping" | "tax" | "discount" | null>(null);
  const blankOrder: OrderDraft = { seller: null, date: "", total: "", shipping: "", tax: "", discount: "", note: "" };
  let orderDraft = $state<OrderDraft>({ ...blankOrder });
  let initialOrderDraft = $state<OrderDraft>({ ...blankOrder });
  let orderFormEl = $state<HTMLFormElement>();
  let newOrderBtn = $state<HTMLButtonElement>();
  let ordersSectionEl = $state<HTMLElement>();
  let loadMoreOrdersBtn = $state<HTMLButtonElement>();
  let toggleAllOrdersBtn = $state<HTMLButtonElement>();
  let retryOrdersBtn = $state<HTMLButtonElement>();

  let loadedOrders = $state<OrderListItem[]>(untrack(() => orders));
  let hasMore = $state(untrack(() => hasMoreOrders));
  let ordersCursor = $state<OrdersCursor | null>(untrack(() => nextOrdersCursor));
  let loadingMoreOrders = $state(false);
  let ordersLoadError = $state("");

  let orderQuery = $state("");
  let orderSeller = $state(untrack(() => initialSeller.trim()));
  let showAllOrders = $state(false);
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  const ordersById = $derived(new Map([...subscriptionBoxes, ...loadedOrders].map((o) => [o.id, o])));
  const subBoxes = (sub: PricesSubscription): OrderListItem[] =>
    "boxIds" in sub
      ? sub.boxIds.slice(0, 6).flatMap((id) => {
          const box = ordersById.get(id);
          return box ? [box] : [];
        })
      : sub.boxes.slice(0, 6);
  const hasBoxes = (sub: PricesSubscription) => ("boxIds" in sub ? sub.boxIds.length > 0 : sub.boxes.length > 0);
  const orderFilterSellers = $derived(
    [
      ...new Set([
        ...(hasMore ? sellers : []),
        ...(orderSeller ? [orderSeller] : []),
        ...loadedOrders.map((o) => o.seller).filter((s): s is string => Boolean(s)),
      ]),
    ].sort((a, b) => a.localeCompare(b)),
  );
  const orderFilterActive = $derived(Boolean(orderQuery.trim() || orderSeller));
  const orderSummaryText = (o: OrderListItem) =>
    formatOrderSummary(o.bags, o.expected, o.total_cents, o.shipping_cents, currency);
  const filteredOrders = $derived.by(() => {
    const q = orderQuery.trim().toLowerCase();
    return loadedOrders.filter((o) => {
      if (orderSeller && o.seller !== orderSeller) return false;
      if (!q) return true;
      const haystack = `${o.label} ${orderSummaryText(o)} ${o.ordered_on} ${o.seller ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });
  });
  let showEnded = $state(false);
  const current = $derived(subscriptions.filter((s) => !s.ended));
  const ended = $derived(subscriptions.filter((s) => s.ended));
  const shownSubs = $derived(showEnded ? [...current, ...ended] : current);
  const shownOrders = $derived(orderFilterActive || showAllOrders ? filteredOrders : filteredOrders.slice(0, 12));
  const showEmptyOrdersError = $derived(
    shownOrders.length === 0 && !creatingOrder && loadedOrders.length > 0 && !loadingMoreOrders && Boolean(ordersLoadError),
  );

  function handleTrackingChange(_: unknown, on: boolean) {
    if (on && !hydrated) {
      refresh();
      return;
    }
    tracking = on;
  }

  async function handleCurrencyChange(value: string) {
    if (!isCurrencyCode(value) || value === currency || currencyStatus === "saving") return;
    const prev = currency;
    clearTimeout(currencyTimer);
    currency = value;
    currencyStatus = "saving";
    currencyError = "";
    try {
      const { error: err } = await actions.settings.update({ currency: value });
      if (err) throw new Error(err.message);
      currencyStatus = "saved";
      currencyTimer = setTimeout(() => {
        if (currencyStatus === "saved") currencyStatus = "idle";
      }, 2000);
    } catch (err) {
      currency = prev;
      currencyStatus = "error";
      currencyError = err instanceof Error ? err.message : "Couldn’t save.";
    }
  }

  let destroyed = false;
  $effect(() => () => {
    destroyed = true;
    clearTimeout(currencyTimer);
  });

  async function fetchOrdersPage(limit: number) {
    if (loadingMoreOrders || !hasMore || !ordersCursor) return false;
    loadingMoreOrders = true;
    ordersLoadError = "";
    try {
      const res = await actions.pricing.ordersPage({ limit, cursor: ordersCursor });
      if (destroyed) return false;
      if (res.error) {
        ordersLoadError = res.error.message;
        return false;
      }
      const seen = new Set(loadedOrders.map((o) => o.id));
      const appended = res.data.orders.filter((o) => !seen.has(o.id));
      loadedOrders = [...loadedOrders, ...appended];
      hasMore = res.data.hasMore;
      ordersCursor = res.data.nextCursor;
      return true;
    } catch {
      if (!destroyed) ordersLoadError = NETWORK_ERROR;
      return false;
    } finally {
      loadingMoreOrders = false;
    }
  }

  async function loadMoreOrders() {
    const trigger = loadMoreOrdersBtn;
    const hadFocus = document.activeElement === trigger;
    if (await fetchOrdersPage(24)) {
      showAllOrders = true;
      if (hadFocus && !hasMore && (document.activeElement === trigger || document.activeElement === document.body)) {
        void restoreFocus(
          () => toggleAllOrdersBtn,
          () => ordersSectionEl,
        );
      }
    }
  }

  async function loadRemainingOrders() {
    while (!destroyed && tracking && orderFilterActive && hasMore && ordersCursor && !ordersLoadError) {
      const ok = await fetchOrdersPage(100);
      if (!ok) break;
    }
  }

  async function retryOrdersSearch(trigger?: HTMLElement | null) {
    if (loadingMoreOrders) return;
    const hadFocus = Boolean(trigger && document.activeElement === trigger);
    ordersLoadError = "";
    if (orderFilterActive) await loadRemainingOrders();
    else await loadMoreOrders();
    if (hadFocus && document.activeElement === document.body) {
      void restoreFocus(
        () => retryOrdersBtn ?? loadMoreOrdersBtn ?? toggleAllOrdersBtn,
        () => ordersSectionEl,
      );
    }
  }

  $effect(() => {
    void orderQuery;
    void orderSeller;
    ordersLoadError = "";
  });

  $effect(() => {
    if (tracking && orderFilterActive && hasMore && ordersCursor && !loadingMoreOrders && !ordersLoadError) {
      void loadRemainingOrders();
    }
  });

  function openNewOrder() {
    orderError = "";
    orderInvalid = null;
    pending = null;
    allowUnload = false;
    orderDraft = { ...blankOrder, date: today };
    initialOrderDraft = { ...orderDraft };
    creatingOrder = true;
    void focusFirstAfterTick(() => orderFormEl);
  }

  function closeNewOrder() {
    creatingOrder = false;
    pending = null;
    orderError = "";
    orderInvalid = null;
    void restoreFocus(() => newOrderBtn);
  }

  function cancelNewOrder() {
    if (orderBusy) return;
    if (orderDirty) return ask("order", closeNewOrder, () => orderFormEl?.querySelector<HTMLElement>("[data-order-cancel]"));
    closeNewOrder();
  }

  function failOrder(field: NonNullable<typeof orderInvalid>, message: string) {
    orderInvalid = field;
    orderError = message;
    document.getElementById(`new-order-${field}`)?.focus();
  }

  function saveOrder(event: SubmitEvent) {
    event.preventDefault();
    void submitOrder(false);
  }

  async function submitOrder(confirmed: boolean) {
    if (orderBusy) return;
    if (!orderDraft.date) return failOrder("date", "Pick the order date.");
    const total = parseMoney(orderDraft.total, currency);
    if (total === null) return failOrder("total", "Enter what the order cost in total.");
    if (total === undefined)
      return failOrder(
        "total",
        zeroDecimal
          ? "Total needs to be a whole amount like 2800, with no minus sign."
          : "Total needs to be an amount like 48 or 48.50, with no minus sign.",
      );
    const fields = ["shipping", "tax", "discount"] as const;
    const [shipping, tax, discount] = fields.map((f) => parseMoney(orderDraft[f], currency));
    const bad = [shipping, tax, discount].findIndex((v) => v === undefined);
    if (bad >= 0)
      return failOrder(
        fields[bad],
        zeroDecimal
          ? `${["Shipping", "Tax", "Discount"][bad]} needs to be a whole amount like 600.`
          : `${["Shipping", "Tax", "Discount"][bad]} needs to be an amount like 6 or 6.50.`,
      );
    const parts = orderPartsError(total, shipping ?? 0, tax ?? 0, discount ?? 0);
    if (parts) return failOrder("shipping", parts);
    if (!confirmed && subDirty) {
      return ask("order", () => void submitOrder(true), () => orderFormEl?.querySelector<HTMLElement>('[type="submit"]'), "Discard your unsaved subscription changes?");
    }
    orderBusy = true;
    orderError = "";
    orderInvalid = null;
    const res = await actions.pricing.createOrder({
      seller: orderDraft.seller?.trim() || null,
      ordered_on: orderDraft.date,
      total_cents: total,
      shipping_cents: shipping ?? 0,
      tax_cents: tax ?? 0,
      discount_cents: discount ?? 0,
      note: orderDraft.note,
    });
    orderBusy = false;
    if (res.error) return void (orderError = res.error.message);
    creatingOrder = false;
    allowUnload = true;
    if (res.data?.id) {
      queueToast({ message: "Order created." });
      navigate(`/orders/${res.data.id}`);
      return;
    }
    reloadWithToast({ message: "Order created." });
  }

  const changed = <T extends object>(draft: T, initial: T) =>
    (Object.keys(draft) as (keyof T)[]).some((key) => (draft[key] ?? "") !== (initial[key] ?? ""));
  // Turning tracking off hides both forms, so their drafts stop guarding until it is back on.
  const subDirty = $derived(tracking && editing !== null && changed(draft, initialDraft));
  const orderDirty = $derived(tracking && creatingOrder && changed(orderDraft, initialOrderDraft));

  $effect(() => {
    if (!subDirty && !orderDirty) pending = null;
  });

  $effect(() => guardUnsavedChanges(() => (subDirty || orderDirty) && !allowUnload));

  function ask(at: Form, proceed: () => void, back: PendingDiscard["back"], message = "Discard unsaved changes?") {
    confirmDelete = null;
    pending = { at, message, proceed, back };
    void focusAfterTick(() => keepEditingBtn);
  }

  function confirmDiscard() {
    if (busy || orderBusy) return;
    const action = pending;
    pending = null;
    action?.proceed();
  }

  function dismissDiscard() {
    if (busy || orderBusy) return;
    const action = pending;
    pending = null;
    if (action) void restoreFocus(action.back, () => addSubBtn);
  }

  /** Row actions reload the page, which would drop an open draft. */
  function rowAction(act: () => void, opener: HTMLElement) {
    if (busy) return;
    if (subDirty) return ask("sub", act, () => opener);
    if (orderDirty) return ask("order", act, () => opener, "Discard your unsaved order?");
    act();
  }

  const title = (sub: PricesSubscription) => (sub.name ? `${sub.seller} ${sub.name}` : sub.seller);

  function billing(sub: PricesSubscription) {
    const extras = [
      sub.shipping_cents && `${formatMoney(sub.shipping_cents, { whole: true, currency })} shipping`,
      sub.tax_cents && `${formatMoney(sub.tax_cents, { whole: true, currency })} tax`,
    ].filter(Boolean);
    return `${sub.bags_per_box} ${sub.bags_per_box === 1 ? "bag" : "bags"} per box, ${formatMoney(sub.price_cents, { whole: true, currency })}${extras.length ? " plus " + extras.join(" and ") : " all-in"}`;
  }

  function openEdit(sub: PricesSubscription | null) {
    error = "";
    invalid = null;
    confirmDelete = null;
    openMenu = null;
    pending = null;
    allowUnload = false;
    editing = sub ? sub.id : "new";
    const next: Draft = sub
      ? {
          seller: sub.seller,
          name: sub.name ?? "",
          bags: String(sub.bags_per_box),
          price: moneyInput(sub.price_cents, currency),
          shipping: moneyInput(sub.shipping_cents || null, currency),
          tax: moneyInput(sub.tax_cents || null, currency),
        }
      : { ...blank };
    draft = { ...next };
    initialDraft = { ...next };
    void focusFirstAfterTick(() => formEl);
  }

  function edit(sub: PricesSubscription | null) {
    if (busy) return;
    const target = sub ? sub.id : "new";
    if (subDirty && editing !== target) {
      return ask("sub", () => openEdit(sub), () => (sub ? subsListEl?.querySelector<HTMLElement>(`[data-sub-edit="${sub.id}"]`) : addSubBtn));
    }
    openEdit(sub);
  }

  function closeEdit() {
    const prev = editing;
    editing = null;
    pending = null;
    error = "";
    invalid = null;
    void restoreFocus(
      () => (prev === "new" ? addSubBtn : typeof prev === "number" ? subsListEl?.querySelector<HTMLElement>(`[data-sub-edit="${prev}"]`) : null),
      () => addSubBtn,
    );
  }

  function cancelEdit() {
    if (busy) return;
    if (subDirty) return ask("sub", closeEdit, () => cancelEditBtn);
    closeEdit();
  }

  function hideEnded() {
    if (ended.some((s) => s.id === editing)) {
      editing = null;
      error = "";
      invalid = null;
      void restoreFocus(() => toggleEndedBtn, () => addSubBtn);
    }
    showEnded = false;
    if (ended.some((s) => s.id === confirmDelete)) confirmDelete = null;
  }

  function toggleEnded() {
    if (!showEnded) return void (showEnded = true);
    if (subDirty && ended.some((s) => s.id === editing)) return ask("sub", hideEnded, () => toggleEndedBtn);
    hideEnded();
  }

  function requestDelete(id: number) {
    if (busy) return;
    openMenu = null;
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
    if (busy) return;
    busy = true;
    error = "";
    const res = await work();
    busy = false;
    if (res.error) {
      error = res.error.message;
      return;
    }
    pending = null;
    allowUnload = true;
    reloadWithToast({ message });
  }

  function toggleMenu(id: number) {
    openMenu = openMenu === id ? null : id;
  }

  function closeMenu(id?: number) {
    const prev = id ?? openMenu;
    openMenu = null;
    if (prev !== null) void restoreFocus(() => subsListEl?.querySelector<HTMLElement>(`[data-sub-menu="${prev}"]`));
  }

  function onMenuKeydown(event: KeyboardEvent, id: number) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closeMenu(id);
  }

  $effect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(`[data-sub-menu-wrap="${openMenu}"]`)) return;
      openMenu = null;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  });

  function changeSub(...args: Parameters<typeof run>) {
    if (busy) return;
    confirmDelete = null;
    openMenu = null;
    return run(...args);
  }

  function fail(field: NonNullable<typeof invalid>, message: string) {
    invalid = field;
    error = message;
    (field === "seller" ? formEl?.querySelector("input") : document.getElementById(`sub-${field}`))?.focus();
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    submitSub(false);
  }

  function submitSub(confirmed: boolean) {
    if (busy) return;
    const seller = draft.seller?.trim();
    const bags = Number(draft.bags);
    const [price, shipping, tax] = [draft.price, draft.shipping, draft.tax].map((v) => parseMoney(v, currency));
    if (!seller) return fail("seller", "Name the seller you subscribe to.");
    if (!Number.isInteger(bags) || bags < 1 || bags > 50) return fail("bags", "Bags per box needs to be a whole number from 1 to 50.");
    if (price === null) return fail("price", "Enter the price of one box.");
    if (price === undefined)
      return fail(
        "price",
        zeroDecimal
          ? "Box price needs to be a whole amount like 3200, with no minus sign."
          : "Box price needs to be an amount like 32 or 32.50, with no minus sign.",
      );
    if (shipping === undefined)
      return fail(
        "shipping",
        zeroDecimal ? "Shipping needs to be a whole amount like 600." : "Shipping needs to be an amount like 6 or 6.50.",
      );
    if (tax === undefined)
      return fail(
        "tax",
        zeroDecimal ? "Tax needs to be a whole amount like 200." : "Tax needs to be an amount like 2 or 2.40.",
      );
    invalid = null;
    if (!confirmed && orderDirty) {
      return ask("sub", () => submitSub(true), () => formEl?.querySelector<HTMLElement>('[type="submit"]'), "Discard your unsaved order?");
    }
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
  {#if !tracking}
    <div class="mb-4 flex gap-3 rounded-md border-2 border-accent/60 bg-accent/8 px-4 py-4 font-ui text-ink sm:px-5">
      <span class="mt-0.5 text-accent"><Icon name="money" size={22} /></span>
      <div>
        <p class="m-0 text-panel font-semibold">Price tracking is optional and off by default.</p>
        <p class="mt-1.5 mb-0 max-w-[62ch] text-ui text-pretty">
          Until you turn on Track prices below, Off Roast shows no cost per bag and no spending in Stats or Rewind. Turning it off again hides costs and spending but keeps every price and order you entered.
        </p>
      </div>
    </div>
  {/if}
  <SettingToggles
    items={[
      {
        key: "price_tracking",
        title: "Track prices",
        hint: "Cost per 100g on each bag, plus spending in Stats and Rewind.",
        on: tracking,
      },
    ]}
    onchange={handleTrackingChange}
  >
    {#if tracking}
      <div class="settings-row settings-row-wrap">
        <div class="settings-row-text">
          <label for="currency-select" class="settings-row-title">Currency</label>
          <span id="currency-hint" class="settings-row-hint">
            Used for order forms, bag costs, Stats, and Rewind. Changing it relabels existing amounts.
          </span>
        </div>
        <div class="settings-row-control relative max-sm:w-full">
          <FieldStatus
            status={currencyStatus}
            inline
            class="max-sm:pointer-events-none max-sm:absolute max-sm:inset-y-0 max-sm:right-7 max-sm:flex"
          />
          <select
            id="currency-select"
            class="field w-full max-sm:pr-12 sm:w-52"
            value={currency}
            disabled={currencyStatus === "saving"}
            aria-describedby={currencyError ? "currency-hint currency-error" : "currency-hint"}
            onchange={(e) => void handleCurrencyChange(e.currentTarget.value)}
          >
            {#each CURRENCIES as item (item.code)}
              <option value={item.code}>{currencyOptionLabel(item.code)}</option>
            {/each}
          </select>
        </div>
        <LiveStatus
          id="currency-error"
          message={currencyError}
          politeness="alert"
          visibility="visible"
          class="note note-error block w-full empty:hidden"
        />
      </div>
    {/if}
  </SettingToggles>
</section>

{#if tracking}<section class="settings-section">
  <h2>Subscriptions</h2>
  <p class="settings-intro">Fills in a box’s price when you add a bag from it. Price changes only affect future boxes.</p>
  <ul bind:this={subsListEl} class="settings-panel">
    {#each shownSubs as sub (sub.id)}{const boxes = $derived(subBoxes(sub))}<li class="settings-row settings-row-wrap">
        {#if editing === sub.id}{@render form()}{:else}
          <div class="settings-row-text">
            <div class="flex items-start justify-between gap-2">
              <div class="grid min-w-0 gap-0.5">
                <span class="settings-row-title flex flex-wrap items-center gap-2">
                  {title(sub)}{#if !sub.active}<span class="rounded border border-line bg-sunken px-1.5 py-0.5 text-micro font-normal text-muted">{sub.ended ? "Ended" : "Paused"}</span>{/if}
                </span>
                <span class="settings-row-hint">{billing(sub)}</span>
              </div>
              {#if confirmDelete !== sub.id}
                <div class="relative shrink-0 sm:hidden" data-sub-menu-wrap={sub.id}>
                  <button
                    type="button"
                    class="inline-flex size-8 items-center justify-center rounded-md border border-transparent bg-sunken text-muted transition-colors duration-100 hover:bg-line hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']"
                    aria-haspopup="menu"
                    aria-expanded={openMenu === sub.id}
                    aria-label={`Actions for ${title(sub)}`}
                    data-sub-menu={sub.id}
                    onclick={() => toggleMenu(sub.id)}
                  >
                    <Icon name="dots-three" size={20} />
                  </button>
                  {#if openMenu === sub.id}
                    <div
                      role="menu"
                      tabindex="-1"
                      aria-label={`Actions for ${title(sub)}`}
                      class="absolute top-full right-0 z-20 mt-1.5 grid min-w-36 gap-0.5 rounded-md border border-line bg-surface p-1 shadow-[var(--shadow-float)]"
                      onkeydown={(e) => onMenuKeydown(e, sub.id)}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        class="flex min-h-10 w-full cursor-pointer items-center rounded px-3 text-left font-ui text-ui font-medium text-ink hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                        aria-disabled={busy || undefined}
                        onclick={() => edit(sub)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        class="flex min-h-10 w-full cursor-pointer items-center rounded px-3 text-left font-ui text-ui font-medium text-ink hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                        aria-disabled={busy || undefined}
                        onclick={(e) =>
                          rowAction(() => void changeSub(() => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }), sub.active ? `Paused ${title(sub)}.` : `Resumed ${title(sub)}.`), e.currentTarget)}
                      >
                        {sub.active ? "Pause" : "Resume"}
                      </button>
                      {#if !sub.ended}
                        <button
                          type="button"
                          role="menuitem"
                          class="flex min-h-10 w-full cursor-pointer items-center rounded px-3 text-left font-ui text-ui font-medium text-danger hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                          aria-disabled={busy || undefined}
                          onclick={(e) => rowAction(() => void changeSub(() => actions.pricing.updateSubscription({ id: sub.id, ended: true }), `Ended ${title(sub)}.`), e.currentTarget)}
                        >
                          End
                        </button>
                      {/if}
                      {#if !hasBoxes(sub)}
                        <button
                          type="button"
                          role="menuitem"
                          class="flex min-h-10 w-full cursor-pointer items-center rounded px-3 text-left font-ui text-ui font-medium text-danger hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                          aria-disabled={busy || undefined}
                          onclick={() => requestDelete(sub.id)}
                        >
                          Remove
                        </button>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/if}
            </div>
            {#if boxes.length > 0}<span class="mt-2 flex flex-wrap gap-1.5 text-label">
                {#each boxes as box (box.id)}<a
                    href={route(`/orders/${box.id}`)}
                    title={orderSummaryText(box)}
                    class={[
                      "inline-flex min-h-8 items-center gap-1.5 rounded border px-2.5 no-underline transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none pointer-coarse:min-h-11",
                      box.open
                        ? "border-accent/40 bg-accent/10 font-medium text-ink hover:border-accent/60 hover:bg-accent/15"
                        : "border-line bg-surface text-muted hover:border-muted hover:bg-sunken hover:text-ink",
                    ]}
                  >
                    {#if box.open}<span class="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true"></span>{/if}
                    <span>{box.label.replace(/^.*, /, "")}</span>{#if box.open}<span class="sr-only"> (open)</span>{/if}
                  </a>{/each}
              </span>{/if}
          </div>
          <div
            class={[
              "settings-row-control max-w-full flex-wrap justify-end",
              confirmDelete === sub.id ? "max-sm:w-full max-sm:justify-start" : "max-sm:hidden",
            ]}
            role={confirmDelete === sub.id ? "group" : undefined}
            aria-labelledby={confirmDelete === sub.id ? `confirm-remove-${sub.id}` : undefined}
          >
            {#if confirmDelete === sub.id}
              <span id={`confirm-remove-${sub.id}`} class="text-ui text-muted">Remove {title(sub)}?</span>
              <button
                type="button"
                class="btn btn-small btn-danger"
                aria-disabled={busy || undefined}
                aria-describedby={`confirm-remove-${sub.id}`}
                onclick={(e) => rowAction(() => void run(() => actions.pricing.deleteSubscription({ id: sub.id }), `Removed ${title(sub)}.`), e.currentTarget)}
                onkeydown={(e) => onConfirmKeydown(e, sub.id)}
              >
                {busy ? "Removing…" : "Yes, remove"}
              </button>
              <button
                type="button"
                class="btn btn-small btn-quiet"
                aria-disabled={busy || undefined}
                data-confirm-keep={sub.id}
                aria-describedby={`confirm-remove-${sub.id}`}
                onclick={() => cancelDelete(sub.id)}
                onkeydown={(e) => onConfirmKeydown(e, sub.id)}
              >
                Keep
              </button>
            {:else}
              <RowActionButton label="Edit" context={title(sub)} class="row-action text-ink" data-sub-edit={sub.id} aria-disabled={busy || undefined} onclick={() => edit(sub)} />
              <RowActionButton
                label={sub.active ? "Pause" : "Resume"}
                context={title(sub)}
                class="row-action min-w-[4.75rem] justify-center"
                aria-disabled={busy || undefined}
                onclick={(e) =>
                  rowAction(() => void changeSub(() => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }), sub.active ? `Paused ${title(sub)}.` : `Resumed ${title(sub)}.`), e.currentTarget)}
              />
              {#if !sub.ended}<RowActionButton
                  label="End"
                  context={title(sub)}
                  class="row-action row-action-danger"
                  aria-disabled={busy || undefined}
                  onclick={(e) => rowAction(() => void changeSub(() => actions.pricing.updateSubscription({ id: sub.id, ended: true }), `Ended ${title(sub)}.`), e.currentTarget)}
                />{/if}
              {#if !hasBoxes(sub)}
                <RowActionButton label="Remove" context={title(sub)} class="row-action row-action-danger" aria-disabled={busy || undefined} data-remove-sub={sub.id} onclick={() => requestDelete(sub.id)} />
              {:else if shownSubs.some((s) => !hasBoxes(s) && s.id !== editing)}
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
          <button bind:this={addSubBtn} type="button" class="btn btn-small btn-quiet" onclick={() => edit(null)}>Add subscription</button>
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
  <LiveStatus
    message={editing === null ? error : ""}
    politeness="alert"
    visibility="visible"
    class="note note-error mt-2 block empty:hidden"
  />
</section>

<section bind:this={ordersSectionEl} tabindex="-1" class="settings-section">
  <h2>Orders</h2>
  <p class="settings-intro">Create one-off orders here or link them when adding a bag.</p>
  <div class="mb-3 flex flex-wrap items-center gap-2 font-ui">
    <SearchField
      class="min-w-[min(12rem,100%)] flex-[1_1_12rem] max-w-none"
      aria-label="Search orders"
      placeholder="Search orders…"
      bind:value={orderQuery}
    />
    {#if orderFilterSellers.length > 0}
      <select
        class={`field field-small w-auto max-w-[12rem] ${orderSeller ? "border-ink bg-sunken font-semibold text-ink" : "text-muted"}`}
        aria-label="Filter by seller"
        bind:value={orderSeller}
      >
        <option value="">All sellers</option>
        {#each orderFilterSellers as seller (seller)}<option value={seller}>{seller}</option>{/each}
      </select>
    {/if}
    <button
      bind:this={newOrderBtn}
      type="button"
      class="btn btn-small btn-quiet shrink-0"
      aria-expanded={creatingOrder}
      disabled={creatingOrder}
      onclick={openNewOrder}
    >
      New order
    </button>
  </div>
  <ul class="settings-panel">
    {#if creatingOrder}
      <li class="settings-row settings-row-wrap bg-sunken/50">
        <form bind:this={orderFormEl} class="grid w-full gap-3" onsubmit={saveOrder} novalidate>
          <div class="grid gap-3 *:min-w-0 min-[420px]:grid-cols-2">
            <Picker
              label="Seller"
              options={sellerOptions}
              placeholder="Shop or roaster you paid"
              bind:value={orderDraft.seller}
            />
            <label class="stack">
              Order date
              <DateInput
                id="new-order-date"
                class="field pr-2"
                max={today}
                bind:value={orderDraft.date}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "date", orderErrorId)}
              />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-3 *:min-w-0 sm:grid-cols-4">
            <label class="stack">
              Total ({sym})
              <input
                id="new-order-total"
                class="field"
                inputmode={moneyInputMode}
                bind:value={orderDraft.total}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "total", orderErrorId)}
              />
            </label>
            <label class="stack">
              Shipping ({sym})
              <input
                id="new-order-shipping"
                class="field"
                inputmode={moneyInputMode}
                placeholder="Optional"
                bind:value={orderDraft.shipping}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "shipping", orderErrorId)}
              />
            </label>
            <label class="stack">
              Tax ({sym})
              <input
                id="new-order-tax"
                class="field"
                inputmode={moneyInputMode}
                placeholder="Optional"
                bind:value={orderDraft.tax}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "tax", orderErrorId)}
              />
            </label>
            <label class="stack">
              Discount ({sym})
              <input
                id="new-order-discount"
                class="field"
                inputmode={moneyInputMode}
                placeholder="Optional"
                bind:value={orderDraft.discount}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "discount", orderErrorId)}
              />
            </label>
          </div>
          <label class="stack">
            Note
            <input id="new-order-note" class="field" maxlength="500" placeholder="Optional" bind:value={orderDraft.note} />
          </label>
          {#if orderError}<FormError id={orderErrorId} message={orderError} />{/if}
          {#if pending?.at === "order"}
            <DiscardConfirm
              labelId="prices-discard-label"
              message={pending.message}
              disabled={busy || orderBusy}
              onDiscard={confirmDiscard}
              onKeepEditing={dismissDiscard}
              bind:keepEditingBtn
            />
          {:else}
            <div class="flex gap-2">
              <button type="submit" class="btn" aria-disabled={orderBusy || undefined}>{orderBusy ? "Saving…" : "Save order"}</button>
              <button type="button" class="btn btn-quiet" data-order-cancel aria-disabled={orderBusy || undefined} onclick={cancelNewOrder}>Cancel</button>
            </div>
          {/if}
        </form>
      </li>
    {/if}
    {#each shownOrders as o (o.id)}<li class="border-line [&+li]:border-t">
        <a href={route(`/orders/${o.id}`)} class="settings-row group no-underline hover:bg-sunken">
          <span class="settings-row-text">
            <span class="settings-row-title underline decoration-[1px] underline-offset-[0.18em] group-hover:decoration-2">{o.label}</span>
            <span class="settings-row-hint">{orderSummaryText(o)}{o.open && o.bags > 0 ? ", open" : ""}{o.bags === 0 ? ", still counts as spending" : ""}</span>
          </span>
          <span class="settings-row-control text-muted" aria-hidden="true"><Icon name="caret-right" size={16} /></span>
        </a>
      </li>{/each}
    {#if shownOrders.length === 0 && !creatingOrder}
      {#if loadedOrders.length === 0}
        <li class="settings-row">
          <span class="settings-row-hint">No orders yet.</span>
        </li>
      {:else if loadingMoreOrders}
        <li class="settings-row">
          <span class="settings-row-hint">Searching older orders…</span>
        </li>
      {:else if ordersLoadError}
        <li class="settings-row settings-row-wrap">
          <p class="note note-error flex-[1_1_16rem] text-ui" aria-hidden="true">Couldn’t search older orders: {ordersLoadError}</p>
          <div class="settings-row-control">
            <button bind:this={retryOrdersBtn} type="button" class="btn btn-small btn-quiet" aria-disabled={loadingMoreOrders || undefined} onclick={(e) => void retryOrdersSearch(e.currentTarget)}>
              Retry search
            </button>
            <button
              type="button"
              class="btn btn-small btn-quiet"
              onclick={() => {
                orderQuery = "";
                orderSeller = "";
              }}
            >
              Clear filters
            </button>
          </div>
        </li>
      {:else}
        <li class="settings-row settings-row-wrap">
          <span class="settings-row-hint">No orders match.</span>
          <div class="settings-row-control">
            <button
              type="button"
              class="btn btn-small btn-quiet"
              onclick={() => {
                orderQuery = "";
                orderSeller = "";
              }}
            >
              Clear filters
            </button>
          </div>
        </li>
      {/if}
    {/if}
  </ul>
  {#if hasMore && !showEmptyOrdersError}<button bind:this={loadMoreOrdersBtn} type="button" class="row-action mt-2" aria-disabled={loadingMoreOrders || undefined} onclick={() => void loadMoreOrders()}>
      {loadingMoreOrders ? "Loading…" : "Show more orders"}
    </button>{:else if !orderFilterActive && filteredOrders.length > 12}<button bind:this={toggleAllOrdersBtn} type="button" class="row-action mt-2" onclick={() => (showAllOrders = !showAllOrders)}>
      {showAllOrders ? "Show fewer" : `Show all ${filteredOrders.length}`}
    </button>{/if}
  <div class={["flex flex-wrap items-center gap-x-3 gap-y-1", ordersLoadError && !showEmptyOrdersError ? "mt-2" : ""]}>
    <LiveStatus
      message={ordersLoadError ? (orderFilterActive ? `Couldn’t search older orders: ${ordersLoadError}` : `Couldn’t load older orders: ${ordersLoadError}`) : ""}
      politeness="alert"
      visibility={showEmptyOrdersError ? "sr-only" : "visible"}
      class={showEmptyOrdersError ? "" : "note note-error text-ui block empty:hidden"}
    />
    {#if ordersLoadError && !showEmptyOrdersError}
      <button bind:this={retryOrdersBtn} type="button" class="row-action" aria-disabled={loadingMoreOrders || undefined} onclick={(e) => void retryOrdersSearch(e.currentTarget)}>
        {orderFilterActive ? "Retry search" : "Retry"}
      </button>
    {/if}
  </div>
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
        Box price ({sym})
        <input id="sub-price" class="field" inputmode={moneyInputMode} bind:value={draft.price} {...fieldErrorAttrs(Boolean(error) && invalid === "price", errorId)} />
      </label>
      <label class="stack">
        Shipping ({sym})
        <input id="sub-shipping" class="field" inputmode={moneyInputMode} bind:value={draft.shipping} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "shipping", errorId)} />
      </label>
      <label class="stack">
        Tax ({sym})
        <input id="sub-tax" class="field" inputmode={moneyInputMode} bind:value={draft.tax} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "tax", errorId)} />
      </label>
    </div>
    {#if error}<FormError id={errorId} message={error} />{:else}<small class="muted">Leave shipping and tax empty if the box price is all-in.</small>{/if}
    {#if pending?.at === "sub"}
      <DiscardConfirm
        labelId="prices-discard-label"
        message={pending.message}
        disabled={busy || orderBusy}
        onDiscard={confirmDiscard}
        onKeepEditing={dismissDiscard}
        bind:keepEditingBtn
      />
    {:else}
      <div class="flex gap-2">
        <button type="submit" class="btn" aria-disabled={busy || undefined}>{busy ? "Saving…" : editing === "new" ? "Add subscription" : "Save"}</button>
        <button bind:this={cancelEditBtn} type="button" class="btn btn-quiet" aria-disabled={busy || undefined} onclick={cancelEdit}>Cancel</button>
      </div>
    {/if}
  </form>
{/snippet}
