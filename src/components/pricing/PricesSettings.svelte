<script lang="ts">
  import { matchesOrderQuery } from "../../shared/order-search";
  import { actions, NETWORK_ERROR, navigate, onNavFailed, refresh, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, focusLost, restoreFocus } from "../../lib/focus";
import { trapTab } from "../../lib/focus-element";
  import { focusableElements, focusElement } from "../../lib/focus-element";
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
    moneyInputMode,
    reformatMoneyInput,
    rescaleMinorUnits,
    validateMoneyField,
    validateOrderMoney,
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
    hasPricedBags = false,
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
    hasPricedBags?: boolean;
    tracking: boolean;
    currency?: CurrencyCode;
    today?: string;
    initialSeller?: string;
  } = $props();
  const hydrated = untrack(() => trackingInitial);
  let tracking = $state(untrack(() => trackingInitial));
  let currency = $state<CurrencyCode>(untrack(() => currencyInitial));
  let pendingCurrency = $state<CurrencyCode | null>(null);
  let savingCurrency = $state<CurrencyCode | null>(null);
  let currencyStatus = $state<"idle" | "saving" | "saved" | "error">("idle");
  let currencyError = $state("");
  let currencyTimer: ReturnType<typeof setTimeout> | undefined;
  let currencyConfirmEl = $state<HTMLDivElement>();
  let cancelCurrencyBtn = $state<HTMLButtonElement>();
  const sym = $derived(currencySymbol(currency));
  const inputMode = $derived(moneyInputMode(currency));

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
  let errorSubId = $state<number | null>(null);
  let invalid = $state<"seller" | "bags" | "price" | "shipping" | "tax" | null>(null);
  const EXPANDED_BOXES_KEY = "offroast:expanded-sub-boxes";
  function readExpandedBoxes(): Record<number, boolean> {
    if (typeof sessionStorage === "undefined") return {};
    try {
      const raw = sessionStorage.getItem(EXPANDED_BOXES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  function toggleExpandedBoxes(id: number) {
    expandedBoxes = { ...expandedBoxes, [id]: !expandedBoxes[id] };
    try {
      sessionStorage.setItem(EXPANDED_BOXES_KEY, JSON.stringify(expandedBoxes));
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }

  let confirmDelete = $state<number | null>(null);
  let confirmEnd = $state<number | null>(null);
  let openMenu = $state<number | null>(null);
  let menuDialog = $state<HTMLDialogElement>();
  let restoreMenuFocus = false;
  let expandedBoxes = $state<Record<number, boolean>>(readExpandedBoxes());
  let busyAction = $state<{ id: number; kind: "pause" | "end" | "delete" } | null>(null);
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

  const ORDERS_PAGE_LIMIT = 24;
  const SEARCH_DEBOUNCE_MS = 250;

  let loadedSubs = $state<PricesSubscription[]>(untrack(() => subscriptions));
  let loadedOrders = $state<OrderListItem[]>(untrack(() => orders));
  let loadedSubBoxes = $state<OrderListItem[]>(
    untrack(() => {
      const seen = new Set(subscriptionBoxes.map((b) => b.id));
      return [...subscriptionBoxes, ...orders.filter((o) => o.box && !seen.has(o.id))];
    }),
  );
  let hasMore = $state(untrack(() => hasMoreOrders));
  let ordersCursor = $state<OrdersCursor | null>(untrack(() => nextOrdersCursor));
  let loadingMoreOrders = $state(false);
  let ordersLoadError = $state("");
  let unfilteredCache = $state<{
    orders: OrderListItem[];
    hasMore: boolean;
    cursor: OrdersCursor | null;
  } | null>(
    untrack(() =>
      initialSeller.trim()
        ? null
        : { orders, hasMore: hasMoreOrders, cursor: nextOrdersCursor },
    ),
  );

  let orderQuery = $state("");
  let orderSeller = $state(untrack(() => initialSeller.trim()));
  let appliedQuery = $state("");
  let appliedSeller = $state(untrack(() => initialSeller.trim()));
  let showAllOrders = $state(false);
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  const ordersById = $derived(new Map([...loadedSubBoxes, ...loadedOrders].map((o) => [o.id, o])));
  // With no unfiltered list yet (a ?seller= link), other orders may exist.
  const hasPricingData = $derived(
    unfilteredCache === null ||
      loadedSubs.length > 0 ||
      loadedOrders.length > 0 ||
      (unfilteredCache?.orders.length ?? 0) > 0 ||
      loadedSubBoxes.length > 0 ||
      hasMore ||
      Boolean(unfilteredCache?.hasMore) ||
      hasPricedBags,
  );
  const INLINE_BOX_CAP = 6;
  const allSubBoxes = (sub: PricesSubscription): OrderListItem[] =>
    "boxIds" in sub
      ? sub.boxIds.flatMap((id) => {
          const box = ordersById.get(id);
          return box ? [box] : [];
        })
      : sub.boxes;
  const subBoxes = (sub: PricesSubscription): { visible: OrderListItem[]; hiddenCount: number; total: number; overflowCount: number } => {
    const all = allSubBoxes(sub);
    const open = all.filter((b) => b.open);
    const closed = all.filter((b) => !b.open);
    if (expandedBoxes[sub.id]) {
      const visible = all.slice(0, Math.max(open.length, INLINE_BOX_CAP));
      return { visible, hiddenCount: 0, total: all.length, overflowCount: Math.max(0, all.length - visible.length) };
    }
    const previewCount = Math.max(open.length, 2);
    const visible = [...open, ...closed.slice(0, Math.max(0, previewCount - open.length))];
    const hiddenCount = Math.max(0, all.length - visible.length);
    return { visible, hiddenCount, total: all.length, overflowCount: 0 };
  };
  const hasBoxes = (sub: PricesSubscription) => ("boxIds" in sub ? sub.boxIds.length > 0 : sub.boxes.length > 0);
  const canFilterLocally = $derived(unfilteredCache !== null && !unfilteredCache.hasMore);
  const orderFilterSellers = $derived(
    [
      ...new Set([
        ...(!canFilterLocally ? sellers : []),
        ...(orderSeller ? [orderSeller] : []),
        ...(canFilterLocally ? unfilteredCache!.orders : loadedOrders)
          .map((o) => o.seller)
          .filter((s): s is string => Boolean(s)),
      ]),
    ].sort((a, b) => a.localeCompare(b)),
  );
  const orderFilterActive = $derived(Boolean(orderQuery.trim() || orderSeller));
  const orderSummaryText = (o: OrderListItem) =>
    formatOrderSummary(o.bags, o.expected, o.total_cents, o.shipping_cents, currency);
  const searchPending = $derived(
    !canFilterLocally && (orderSeller !== appliedSeller || orderQuery.trim() !== appliedQuery),
  );
  const displayedOrders = $derived.by(() => {
    const q = orderQuery.trim().toLowerCase();
    // While a server search is pending, narrow the rows already here.
    const base = canFilterLocally ? unfilteredCache!.orders : loadedOrders;
    if (!canFilterLocally && !searchPending) return base;
    return base.filter(
      (o) => (!orderSeller || o.seller === orderSeller) && (!q || matchesOrderQuery(o, orderSummaryText(o), q)),
    );
  });
  let showEnded = $state(false);
  const current = $derived(loadedSubs.filter((s) => !s.ended));
  const ended = $derived(loadedSubs.filter((s) => s.ended));
  const shownSubs = $derived(showEnded ? [...current, ...ended] : current);
  const openMenuSub = $derived(openMenu === null ? null : (shownSubs.find((s) => s.id === openMenu) ?? null));
  const shownOrders = $derived(orderFilterActive || showAllOrders ? displayedOrders : displayedOrders.slice(0, 12));
  const showEmptyOrdersError = $derived(
    shownOrders.length === 0 && !creatingOrder && !loadingMoreOrders && Boolean(ordersLoadError),
  );

  function handleTrackingChange(_: unknown, on: boolean) {
    if (on && !hydrated) {
      refresh();
      return;
    }
    if (!on) {
      pendingCurrency = null;
      dismissMenu();
    }
    tracking = on;
  }

  function rescaleOrderItem(order: OrderListItem, prev: CurrencyCode, next: CurrencyCode): OrderListItem {
    return {
      ...order,
      total_cents: rescaleMinorUnits(order.total_cents, prev, next),
      shipping_cents: rescaleMinorUnits(order.shipping_cents, prev, next),
    };
  }

  function rescaleSub(sub: PricesSubscription, prev: CurrencyCode, next: CurrencyCode): PricesSubscription {
    const price_cents = rescaleMinorUnits(sub.price_cents, prev, next);
    const shipping_cents = rescaleMinorUnits(sub.shipping_cents, prev, next);
    const tax_cents = rescaleMinorUnits(sub.tax_cents, prev, next);
    const box_cents = price_cents + shipping_cents + tax_cents;
    if ("boxes" in sub) {
      return {
        ...sub,
        price_cents,
        shipping_cents,
        tax_cents,
        box_cents,
        boxes: sub.boxes.map((box) => rescaleOrderItem(box, prev, next)),
      };
    }
    return { ...sub, price_cents, shipping_cents, tax_cents, box_cents };
  }

  function reformatDraft(d: Draft, prev: CurrencyCode, next: CurrencyCode): Draft {
    return {
      ...d,
      price: reformatMoneyInput(d.price, prev, next),
      shipping: reformatMoneyInput(d.shipping, prev, next),
      tax: reformatMoneyInput(d.tax, prev, next),
    };
  }

  function reformatOrderDraft(d: OrderDraft, prev: CurrencyCode, next: CurrencyCode): OrderDraft {
    return {
      ...d,
      total: reformatMoneyInput(d.total, prev, next),
      shipping: reformatMoneyInput(d.shipping, prev, next),
      tax: reformatMoneyInput(d.tax, prev, next),
      discount: reformatMoneyInput(d.discount, prev, next),
    };
  }

  async function handleCurrencyChange(select: HTMLSelectElement) {
    const { value } = select;
    if (!isCurrencyCode(value) || currencyStatus === "saving") {
      select.value = savingCurrency ?? pendingCurrency ?? currency;
      return;
    }
    if (value === currency) {
      pendingCurrency = null;
      return;
    }
    const crossesBoundary = currencyDecimals(value) !== currencyDecimals(currency);
    if (crossesBoundary && hasPricingData) {
      currencyError = "";
      pendingCurrency = value;
      void focusAfterTick(() => cancelCurrencyBtn);
      return;
    }
    pendingCurrency = null;
    await commitCurrencyChange(value);
  }

  function cancelCurrencyChange() {
    if (currencyStatus === "saving") return;
    pendingCurrency = null;
    void restoreFocus(() => document.getElementById("currency-select"));
  }

  function onCurrencyConfirmKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cancelCurrencyChange();
  }

  async function confirmCurrencyChange() {
    if (!pendingCurrency || currencyStatus === "saving") return;
    await commitCurrencyChange(pendingCurrency);
  }

  async function commitCurrencyChange(value: CurrencyCode) {
    const prev = currency;
    const crossesBoundary = currencyDecimals(value) !== currencyDecimals(prev);
    clearTimeout(currencyTimer);
    savingCurrency = value;
    currencyStatus = "saving";
    currencyError = "";
    try {
      const { error: err } = await actions.settings.update({ currency: value });
      if (destroyed) return;
      if (err) throw new Error(err.message);
      const shouldRestoreFocus = Boolean(currencyConfirmEl?.contains(document.activeElement));
      currency = value;
      pendingCurrency = null;
      savingCurrency = null;
      if (crossesBoundary) {
        loadedSubs = loadedSubs.map((sub) => rescaleSub(sub, prev, value));
        loadedOrders = loadedOrders.map((order) => rescaleOrderItem(order, prev, value));
        loadedSubBoxes = loadedSubBoxes.map((box) => rescaleOrderItem(box, prev, value));
        if (unfilteredCache) {
          unfilteredCache = {
            ...unfilteredCache,
            orders: unfilteredCache.orders.map((order) => rescaleOrderItem(order, prev, value)),
          };
        }
      }
      if (editing !== null) {
        draft = reformatDraft(draft, prev, value);
        initialDraft = reformatDraft(initialDraft, prev, value);
      }
      if (creatingOrder) {
        orderDraft = reformatOrderDraft(orderDraft, prev, value);
        initialOrderDraft = reformatOrderDraft(initialOrderDraft, prev, value);
      }
      currencyStatus = "saved";
      if (shouldRestoreFocus) void restoreFocus(() => document.getElementById("currency-select"));
      currencyTimer = setTimeout(() => {
        if (currencyStatus === "saved") currencyStatus = "idle";
      }, 2000);
    } catch (err) {
      if (destroyed) return;
      const shouldRestoreFocus = Boolean(currencyConfirmEl?.contains(document.activeElement));
      savingCurrency = null;
      pendingCurrency = null;
      currencyStatus = "error";
      currencyError = err instanceof Error ? err.message : "Couldn’t save.";
      if (shouldRestoreFocus) void restoreFocus(() => document.getElementById("currency-select"));
    }
  }

  let destroyed = false;
  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let ordersRequestId = 0;
  $effect(() => () => {
    destroyed = true;
    clearTimeout(currencyTimer);
    clearTimeout(searchDebounceTimer);
  });

  function buildOrdersPageInput(
    limit: number,
    options: { cursor?: OrdersCursor | null; seller?: string; query?: string } = {},
  ) {
    const input: { limit: number; cursor?: OrdersCursor | null; seller?: string; query?: string } = { limit };
    if (options.cursor) input.cursor = options.cursor;
    if (options.seller) input.seller = options.seller;
    if (options.query) input.query = options.query;
    return input;
  }

  async function fetchOrdersPage(
    limit: number,
    { mode, seller = "", query = "", cursor = null }: { mode: "append" | "replace"; seller?: string; query?: string; cursor?: OrdersCursor | null },
  ) {
    if (mode === "append" && (loadingMoreOrders || !hasMore || !cursor)) return false;
    const reqId = ++ordersRequestId;
    loadingMoreOrders = true;
    ordersLoadError = "";
    if (mode === "replace") {
      loadedOrders = [];
      hasMore = false;
      ordersCursor = null;
    }
    try {
      const res = await actions.pricing.ordersPage(buildOrdersPageInput(limit, { cursor, seller, query }));
      if (destroyed || reqId !== ordersRequestId) return false;
      if (res.error) {
        ordersLoadError = res.error.message;
        return false;
      }
      if (mode === "replace") {
        loadedOrders = res.data.orders;
      } else {
        const seen = new Set(loadedOrders.map((o) => o.id));
        const appended = res.data.orders.filter((o) => !seen.has(o.id));
        loadedOrders = [...loadedOrders, ...appended];
      }
      hasMore = res.data.hasMore;
      ordersCursor = res.data.nextCursor;
      if (!seller && !query) {
        unfilteredCache = { orders: loadedOrders, hasMore, cursor: ordersCursor };
      }
      return true;
    } catch {
      if (!destroyed && reqId === ordersRequestId) ordersLoadError = NETWORK_ERROR;
      return false;
    } finally {
      if (reqId === ordersRequestId) loadingMoreOrders = false;
    }
  }

  async function applyServerFilter(seller: string, query: string) {
    appliedSeller = seller;
    appliedQuery = query;
    return fetchOrdersPage(ORDERS_PAGE_LIMIT, { mode: "replace", seller, query });
  }

  function restoreUnfilteredCache() {
    if (!unfilteredCache) return;
    clearTimeout(searchDebounceTimer);
    ordersRequestId += 1;
    loadingMoreOrders = false;
    ordersLoadError = "";
    appliedSeller = "";
    appliedQuery = "";
    loadedOrders = unfilteredCache.orders;
    hasMore = unfilteredCache.hasMore;
    ordersCursor = unfilteredCache.cursor;
  }

  function clearOrderFilters() {
    orderQuery = "";
    orderSeller = "";
  }

  async function loadMoreOrders() {
    const trigger = loadMoreOrdersBtn;
    const hadFocus = document.activeElement === trigger;
    if (
      await fetchOrdersPage(ORDERS_PAGE_LIMIT, {
        mode: "append",
        seller: appliedSeller,
        query: appliedQuery,
        cursor: ordersCursor,
      })
    ) {
      if (!orderFilterActive) showAllOrders = true;
      if (hadFocus && !hasMore && (document.activeElement === trigger || focusLost())) {
        void restoreFocus(
          () => (!orderFilterActive ? toggleAllOrdersBtn : undefined),
          () => ordersSectionEl,
        );
      }
    }
  }

  async function retryOrdersSearch(trigger?: HTMLElement | null) {
    if (loadingMoreOrders) return;
    const hadFocus = Boolean(trigger && document.activeElement === trigger);
    ordersLoadError = "";
    if (hasMore && ordersCursor) {
      await loadMoreOrders();
    } else {
      await applyServerFilter(orderSeller, orderQuery.trim());
    }
    if (hadFocus && focusLost()) {
      void restoreFocus(
        () => retryOrdersBtn ?? loadMoreOrdersBtn ?? (!orderFilterActive ? toggleAllOrdersBtn : undefined),
        () => ordersSectionEl,
      );
    }
  }

  $effect(() => {
    const seller = orderSeller;
    const query = orderQuery.trim();
    if (!tracking) {
      clearTimeout(searchDebounceTimer);
      return;
    }
    const prevSeller = untrack(() => appliedSeller);
    const prevQuery = untrack(() => appliedQuery);
    // Cleared first: going back to the applied search must drop the one still waiting.
    clearTimeout(searchDebounceTimer);
    if (seller === prevSeller && query === prevQuery) return;

    ordersLoadError = "";

    if (!seller && !query && untrack(() => unfilteredCache !== null)) {
      restoreUnfilteredCache();
      return;
    }

    if (untrack(() => canFilterLocally)) {
      appliedSeller = seller;
      appliedQuery = query;
      return;
    }

    if (seller !== prevSeller) {
      void applyServerFilter(seller, query);
      return;
    }

    searchDebounceTimer = setTimeout(() => {
      if (destroyed || !tracking) return;
      void applyServerFilter(seller, query);
    }, SEARCH_DEBOUNCE_MS);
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
    const money = validateOrderMoney(
      { total: orderDraft.total, shipping: orderDraft.shipping, tax: orderDraft.tax, discount: orderDraft.discount },
      currency,
    );
    if (!money.ok) {
      const { field, message } = money.firstError;
      return failOrder(field === "parts" || field === "items" ? "shipping" : field, message);
    }
    if (!confirmed && subDirty) {
      return ask("order", () => void submitOrder(true), () => orderFormEl?.querySelector<HTMLElement>('[type="submit"]'), "Discard your unsaved subscription changes?");
    }
    orderBusy = true;
    orderError = "";
    orderInvalid = null;
    const res = await actions.pricing.createOrder({
      seller: orderDraft.seller?.trim() || null,
      ordered_on: orderDraft.date,
      total_cents: money.values.total_cents,
      shipping_cents: money.values.shipping_cents,
      tax_cents: money.values.tax_cents,
      discount_cents: money.values.discount_cents,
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

  $effect(() =>
    onNavFailed(() => {
      if (busy || orderBusy) return;
      allowUnload = false;
    }),
  );

  function ask(at: Form, proceed: () => void, back: PendingDiscard["back"], message = "Discard unsaved changes?") {
    dismissMenu();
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
  function rowAction(act: () => void, opener: HTMLElement | PendingDiscard["back"]) {
    if (busy) return;
    const back: PendingDiscard["back"] = typeof opener === "function" ? opener : () => opener;
    if (subDirty) return ask("sub", act, back);
    if (orderDirty) return ask("order", act, back, "Discard your unsaved order?");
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
    confirmEnd = null;
    dismissMenu();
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

  function edit(sub: PricesSubscription | null, back?: PendingDiscard["back"]) {
    if (busy) return;
    dismissMenu();
    const target = sub ? sub.id : "new";
    if (subDirty && editing !== target) {
      return ask(
        "sub",
        () => openEdit(sub),
        back ?? (() => (sub ? rowControl(`[data-sub-edit="${sub.id}"]`, sub.id) : addSubBtn)),
      );
    }
    openEdit(sub);
  }

  /** The row's own button is hidden on phones, where its actions sheet is the way back. */
  function rowControl(selector: string, id: number) {
    const el = subsListEl?.querySelector<HTMLElement>(selector);
    return el && (el.checkVisibility?.() ?? true) ? el : menuTrigger(id);
  }

  function closeEdit() {
    const prev = editing;
    editing = null;
    pending = null;
    error = "";
    invalid = null;
    void restoreFocus(
      () => (prev === "new" ? addSubBtn : typeof prev === "number" ? rowControl(`[data-sub-edit="${prev}"]`, prev) : null),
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
    dismissMenu();
    confirmEnd = null;
    confirmDelete = id;
    void focusAfterTick(() => subsListEl?.querySelector<HTMLElement>(`[data-confirm-keep="${id}"]`));
  }

  function cancelDelete(id: number) {
    if (busy) return;
    confirmDelete = null;
    void restoreFocus(() => rowControl(`[data-remove-sub="${id}"]`, id));
  }

  function requestEnd(id: number) {
    if (busy) return;
    dismissMenu();
    confirmDelete = null;
    confirmEnd = id;
    void focusAfterTick(() => subsListEl?.querySelector<HTMLElement>(`[data-confirm-end-keep="${id}"]`));
  }

  function cancelEnd(id: number) {
    if (busy) return;
    confirmEnd = null;
    void restoreFocus(() => rowControl(`[data-end-sub="${id}"]`, id));
  }

  function onConfirmKeydown(event: KeyboardEvent, id: number) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (confirmEnd === id) void cancelEnd(id);
    else void cancelDelete(id);
  }

  function viewSellerOrders(seller: string) {
    orderQuery = "";
    orderSeller = seller;
    ordersSectionEl?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function run(work: () => Promise<{ error?: { message: string } }>, message: string, action?: { id: number; kind: "pause" | "end" | "delete" }) {
    if (busy) return;
    busy = true;
    busyAction = action ?? null;
    error = "";
    errorSubId = null;
    const res = await work();
    busy = false;
    busyAction = null;
    if (res.error) {
      error = res.error.message;
      errorSubId = action?.id ?? null;
      return;
    }
    pending = null;
    allowUnload = true;
    reloadWithToast({ message });
  }

  const menuTrigger = (id: number) => subsListEl?.querySelector<HTMLElement>(`[data-sub-menu="${id}"]`);

  function dismissMenu() {
    restoreMenuFocus = false;
    openMenu = null;
    if (menuDialog?.open) menuDialog.close();
  }

  function toggleMenu(id: number) {
    if (openMenu === id) {
      closeMenu(id);
      return;
    }
    if (typeof matchMedia === "function" && matchMedia("(min-width: 40rem)").matches) return;
    openMenu = id;
  }

  function closeMenu(id?: number) {
    const prev = id ?? openMenu;
    dismissMenu();
    if (prev !== null) void restoreFocus(() => menuTrigger(prev), () => addSubBtn);
  }

  function onMenuClose() {
    const prev = openMenu;
    const shouldRestore = restoreMenuFocus;
    restoreMenuFocus = false;
    openMenu = null;
    if (shouldRestore && prev !== null) {
      void restoreFocus(() => menuTrigger(prev), () => addSubBtn);
    }
  }

  function onMenuClick(event: MouseEvent) {
    if (event.target === menuDialog) closeMenu();
  }

  function onMenuKeydown(event: KeyboardEvent) {
    if (menuDialog?.open) trapTab(event, menuDialog);
  }

  $effect(() => {
    if (!openMenuSub) {
      if (menuDialog?.open) dismissMenu();
      return;
    }
    if (!menuDialog) return;
    if (!menuDialog.open) {
      restoreMenuFocus = true;
      menuDialog.showModal();
      void focusFirstAfterTick(() => menuDialog);
    }
  });

  $effect(() => {
    if (openMenu === null || typeof matchMedia !== "function") return;
    const mql = matchMedia("(min-width: 40rem)");
    if (mql.matches) {
      dismissMenu();
      return;
    }
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) dismissMenu();
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  });

  function changeSub(
    work: Parameters<typeof run>[0],
    message: Parameters<typeof run>[1],
    action?: Parameters<typeof run>[2],
    restoreTo?: PendingDiscard["back"],
  ) {
    if (busy) return;
    const fromMenu = openMenu;
    confirmDelete = null;
    confirmEnd = null;
    dismissMenu();
    const focusBack = restoreTo ?? (fromMenu !== null ? () => menuTrigger(fromMenu) : null);
    if (focusBack) void restoreFocus(focusBack, () => addSubBtn);
    return run(work, message, action);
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
    if (!seller) return fail("seller", "Name the seller you subscribe to.");
    if (!Number.isInteger(bags) || bags < 1 || bags > 50) return fail("bags", "Bags per box needs to be a whole number from 1 to 50.");
    const price = validateMoneyField(draft.price, {
      label: "Box price",
      currency,
      required: true,
      requiredMessage: "Enter the price of one box.",
      example: { decimal: "32 or 32.50", whole: "3200" },
    });
    if (!price.ok) return fail("price", price.error);
    const shipping = validateMoneyField(draft.shipping, { label: "Shipping", currency });
    if (!shipping.ok) return fail("shipping", shipping.error);
    const tax = validateMoneyField(draft.tax, { label: "Tax", currency });
    if (!tax.ok) return fail("tax", tax.error);
    invalid = null;
    if (!confirmed && orderDirty) {
      return ask("sub", () => submitSub(true), () => formEl?.querySelector<HTMLElement>('[type="submit"]'), "Discard your unsaved order?");
    }
    const fields = {
      seller,
      name: draft.name.trim(),
      bags_per_box: bags,
      price_cents: price.value,
      shipping_cents: shipping.value ?? 0,
      tax_cents: tax.value ?? 0,
    };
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
            Used for order forms, bag costs, Stats, and Rewind. Changing it keeps face values; switching to a zero-decimal currency rounds cents to whole units.
          </span>
        </div>
        <div class="settings-row-control relative max-w-full max-sm:w-full">
          <FieldStatus
            status={currencyStatus}
            inline
            class="max-sm:pointer-events-none max-sm:absolute max-sm:inset-y-0 max-sm:right-7 max-sm:flex"
          />
          <select
            id="currency-select"
            class="field w-full max-w-full max-sm:pr-12 sm:w-auto sm:min-w-52"
            value={savingCurrency ?? pendingCurrency ?? currency}
            aria-disabled={currencyStatus === "saving" || undefined}
            {...fieldErrorAttrs(Boolean(currencyError), "currency-error", "currency-hint")}
            onchange={(e) => void handleCurrencyChange(e.currentTarget)}
          >
            {#each CURRENCIES as item (item.code)}
              <option value={item.code}>{currencyOptionLabel(item.code)}</option>
            {/each}
          </select>
        </div>
        {#if pendingCurrency}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            bind:this={currencyConfirmEl}
            class="mt-1 flex w-full flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-sunken/60 px-3 py-2.5 font-ui text-ui"
            role="group"
            aria-labelledby="currency-confirm-label"
            onkeydown={onCurrencyConfirmKeydown}
          >
            <span id="currency-confirm-label" class="min-w-0 flex-[1_1_16rem] text-muted">
              {#if currencyDecimals(pendingCurrency) === 0}
                Switch to {pendingCurrency}? Existing prices will keep their face value and fractional cents will round to whole units.
              {:else}
                Switch to {pendingCurrency}? Existing prices will keep their face value as whole amounts in {pendingCurrency}.
              {/if}
            </span>
            <span class="flex flex-nowrap items-center gap-2">
              <button
                type="button"
                class="btn btn-small"
                aria-disabled={currencyStatus === "saving" || undefined}
                aria-describedby="currency-confirm-label"
                onclick={() => void confirmCurrencyChange()}
              >
                {currencyStatus === "saving" ? "Switching…" : `Switch to ${pendingCurrency}`}
              </button>
              <button
                bind:this={cancelCurrencyBtn}
                type="button"
                class="btn btn-small btn-quiet"
                aria-disabled={currencyStatus === "saving" || undefined}
                aria-describedby="currency-confirm-label"
                onclick={cancelCurrencyChange}
              >
                Cancel
              </button>
            </span>
          </div>
        {/if}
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
    {#each shownSubs as sub, index (sub.id)}{const boxes = $derived(subBoxes(sub))}{#if showEnded && sub.ended && (index === 0 || !shownSubs[index - 1]?.ended)}<li class="border-t border-line bg-sunken/60 px-4 py-1.5 text-micro font-semibold text-muted first:border-t-0 sm:px-5">Ended</li>{/if}<li class="settings-row settings-row-wrap">
        {#if editing === sub.id}{@render form()}{:else}
          <div class="settings-row-text">
            <div class="flex items-start justify-between gap-2">
              <div class="grid min-w-0 gap-0.5">
                <span class="settings-row-title flex flex-wrap items-center gap-2">
                  {title(sub)}{#if !sub.active}<span class="rounded border border-line bg-sunken px-1.5 py-0.5 text-micro font-normal text-muted">{sub.ended ? "Ended" : "Paused"}</span>{/if}
                </span>
                <span class="settings-row-hint">{billing(sub)}</span>
              </div>
              {#if confirmDelete !== sub.id && confirmEnd !== sub.id}
                <div class="shrink-0 sm:hidden">
                  <button
                    type="button"
                    class="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors duration-100 hover:border-muted hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 aria-disabled:opacity-50 motion-reduce:transition-none pointer-coarse:size-11"
                    aria-haspopup="dialog"
                    aria-expanded={openMenu === sub.id}
                    aria-disabled={busy || undefined}
                    aria-label={`Actions for ${title(sub)}`}
                    data-sub-menu={sub.id}
                    onclick={() => !busy && toggleMenu(sub.id)}
                  >
                    <Icon name="dots-three" size={20} />
                  </button>
                </div>
              {/if}
            </div>
            {#if boxes.visible.length > 0}<div class="mt-2 flex flex-wrap items-center gap-1.5 text-label">
                {#each boxes.visible as box (box.id)}<a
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
                    <span>{box.label.replace(/^.*, /, "")}</span>{#if box.open && box.expected > 0}<span class="text-micro font-normal text-muted tabular-nums" aria-hidden="true">{box.bags}/{box.expected}</span><span class="sr-only">, {box.bags} of {box.expected} bags logged, open</span>{:else if box.open}<span class="sr-only">, open</span>{/if}
                  </a>{/each}
                {#if boxes.hiddenCount > 0 || expandedBoxes[sub.id]}
                  <button
                    type="button"
                    class="inline-flex min-h-8 cursor-pointer items-center rounded border border-transparent bg-transparent px-2 font-ui text-label font-medium text-muted transition-colors duration-100 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none pointer-coarse:min-h-11"
                    aria-expanded={Boolean(expandedBoxes[sub.id])}
                    onclick={() => toggleExpandedBoxes(sub.id)}
                  >
                    {expandedBoxes[sub.id] ? "Fewer" : `${boxes.hiddenCount} older`}
                  </button>
                {/if}
                {#if expandedBoxes[sub.id] && boxes.overflowCount > 0}
                  <span class="text-micro text-muted">Latest {boxes.visible.length} of {boxes.total}</span>
                  <button
                    type="button"
                    class="inline-flex min-h-8 cursor-pointer items-center rounded border border-transparent px-2 font-ui text-label font-medium text-accent transition-colors duration-100 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none pointer-coarse:min-h-11"
                    onclick={() => viewSellerOrders(sub.seller)}
                  >
                    All {sub.seller} orders
                  </button>
                {/if}
              </div>{/if}
          </div>
          <div
            class={[
              "settings-row-control max-w-full flex-wrap justify-end",
              confirmDelete === sub.id || confirmEnd === sub.id ? "max-sm:w-full max-sm:justify-start" : "max-sm:hidden",
            ]}
            role={confirmDelete === sub.id || confirmEnd === sub.id ? "group" : undefined}
            aria-labelledby={confirmDelete === sub.id ? `confirm-remove-${sub.id}` : confirmEnd === sub.id ? `confirm-end-${sub.id}` : undefined}
          >
            {#if confirmDelete === sub.id}
              <span id={`confirm-remove-${sub.id}`} class="text-ui text-muted">Remove {title(sub)}?</span>
              <span class="flex items-center gap-2">
                <button
                  type="button"
                  class="btn btn-small btn-danger"
                  aria-disabled={busy || undefined}
                  aria-describedby={`confirm-remove-${sub.id}`}
                  onclick={(e) => rowAction(() => void run(() => actions.pricing.deleteSubscription({ id: sub.id }), `Removed ${title(sub)}.`, { id: sub.id, kind: "delete" }), e.currentTarget)}
                  onkeydown={(e) => onConfirmKeydown(e, sub.id)}
                >
                  {busy && busyAction?.id === sub.id && busyAction.kind === "delete" ? "Removing…" : "Yes, remove"}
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
              </span>
            {:else if confirmEnd === sub.id}
              <span id={`confirm-end-${sub.id}`} class="text-ui text-muted">End {title(sub)}? Past boxes stay in Orders.</span>
              <span class="flex items-center gap-2">
                <button
                  type="button"
                  class="btn btn-small btn-danger"
                  aria-disabled={busy || undefined}
                  aria-describedby={`confirm-end-${sub.id}`}
                  onclick={(e) => rowAction(() => void run(() => actions.pricing.updateSubscription({ id: sub.id, ended: true }), `Ended ${title(sub)}.`, { id: sub.id, kind: "end" }), e.currentTarget)}
                  onkeydown={(e) => onConfirmKeydown(e, sub.id)}
                >
                  {busy && busyAction?.id === sub.id && busyAction.kind === "end" ? "Ending…" : "End subscription"}
                </button>
                <button
                  type="button"
                  class="btn btn-small btn-quiet"
                  aria-disabled={busy || undefined}
                  data-confirm-end-keep={sub.id}
                  aria-describedby={`confirm-end-${sub.id}`}
                  onclick={() => cancelEnd(sub.id)}
                  onkeydown={(e) => onConfirmKeydown(e, sub.id)}
                >
                  Keep
                </button>
              </span>
            {:else}
              <RowActionButton label="Edit" context={title(sub)} class="row-action text-ink" data-sub-edit={sub.id} aria-disabled={busy || undefined} onclick={() => edit(sub)} />
              <RowActionButton
                label={busy && busyAction?.id === sub.id && busyAction.kind === "pause" ? (sub.active ? "Pausing…" : "Resuming…") : sub.active ? "Pause" : "Resume"}
                context={title(sub)}
                title={sub.active ? "Stops auto-fill; stays in this list" : "Auto-fills box prices again"}
                class="row-action min-w-[4.75rem] justify-center"
                aria-disabled={busy || undefined}
                onclick={(e) =>
                  rowAction(() => void changeSub(() => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }), sub.active ? `Paused ${title(sub)}.` : `Resumed ${title(sub)}.`, { id: sub.id, kind: "pause" }), e.currentTarget)}
              />
              {#if !sub.ended}<RowActionButton
                  label="End"
                  context={title(sub)}
                  title="Hides it here; past boxes stay in Orders"
                  class="row-action row-action-danger"
                  data-end-sub={sub.id}
                  aria-disabled={busy || undefined}
                  onclick={() => requestEnd(sub.id)}
                />{/if}
              {#if !hasBoxes(sub)}
                <RowActionButton label="Remove" context={title(sub)} class="row-action row-action-danger" aria-disabled={busy || undefined} data-remove-sub={sub.id} onclick={() => requestDelete(sub.id)} />
              {:else if shownSubs.some((s) => !hasBoxes(s) && s.id !== editing)}
                <span class="row-action invisible" aria-hidden="true">Remove</span>
              {/if}
            {/if}
          </div>
          <LiveStatus
            message={editing === null && errorSubId === sub.id ? error : ""}
            politeness="alert"
            visibility="visible"
            class="note note-error block w-full empty:hidden"
          />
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
  <dialog
    bind:this={menuDialog}
    aria-labelledby={openMenuSub ? `sub-sheet-title-${openMenuSub.id}` : undefined}
    class="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-[0.9rem] border-0 border-t border-line bg-surface p-0 text-ink shadow-[var(--shadow-float)] backdrop:bg-ink/30 sm:hidden"
    onclick={onMenuClick}
    onkeydown={onMenuKeydown}
    onclose={onMenuClose}
  >
    {#if openMenuSub}
      <div class="px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <div class="mb-2 flex items-center justify-between gap-2">
          <h3 id={`sub-sheet-title-${openMenuSub.id}`} class="m-0 font-ui text-panel font-semibold text-ink">{title(openMenuSub)}</h3>
          <button
            type="button"
            aria-label="Close actions menu"
            class="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onclick={() => closeMenu(openMenuSub.id)}
          >
            <Icon name="x" size={18} />
          </button>
        </div>
        <div class="grid gap-1">
          <button
            type="button"
            class="flex min-h-11 w-full cursor-pointer items-center rounded-md px-3 text-left font-ui text-body font-medium text-ink hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-disabled:opacity-50"
            aria-disabled={busy || undefined}
            onclick={() => {
              const sub = openMenuSub;
              edit(sub, () => menuTrigger(sub.id));
            }}
          >
            Edit
          </button>
          <button
            type="button"
            class="grid min-h-11 w-full cursor-pointer rounded-md px-3 py-2 text-left font-ui hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-disabled:opacity-50"
            aria-disabled={busy || undefined}
            onclick={() => {
              const sub = openMenuSub;
              const opener = () => menuTrigger(sub.id);
              rowAction(
                () =>
                  void changeSub(
                    () => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }),
                    sub.active ? `Paused ${title(sub)}.` : `Resumed ${title(sub)}.`,
                    { id: sub.id, kind: "pause" },
                    opener,
                  ),
                opener,
              );
            }}
          >
            <span class="text-body font-medium text-ink">
              {busy && busyAction?.id === openMenuSub.id && busyAction.kind === "pause" ? (openMenuSub.active ? "Pausing…" : "Resuming…") : openMenuSub.active ? "Pause" : "Resume"}
            </span>
            <span class="text-label text-muted">{openMenuSub.active ? "Stops auto-fill; stays in this list" : "Auto-fills box prices again"}</span>
          </button>
          {#if !openMenuSub.ended}
            <button
              type="button"
              class="grid min-h-11 w-full cursor-pointer rounded-md px-3 py-2 text-left font-ui hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-disabled:opacity-50"
              aria-disabled={busy || undefined}
              onclick={() => requestEnd(openMenuSub.id)}
            >
              <span class="text-body font-medium text-danger">End</span>
              <span class="text-label text-muted">Hides it here; past boxes stay in Orders</span>
            </button>
          {/if}
          {#if !hasBoxes(openMenuSub)}
            <button
              type="button"
              class="grid min-h-11 w-full cursor-pointer rounded-md px-3 py-2 text-left font-ui hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-disabled:opacity-50"
              aria-disabled={busy || undefined}
              onclick={() => requestDelete(openMenuSub.id)}
            >
              <span class="text-body font-medium text-danger">Remove</span>
              <span class="text-label text-muted">Deletes this subscription</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </dialog>
  {#if ended.length > 0}<button
      bind:this={toggleEndedBtn}
      type="button"
      class="row-action mt-2"
      aria-expanded={showEnded}
      onclick={toggleEnded}
    >
      {showEnded ? "Hide ended" : `Show ended (${ended.length})`}
    </button>{/if}
  <LiveStatus
    message={editing === null && errorSubId === null ? error : ""}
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
      maxlength={120}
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
                inputmode={inputMode}
                bind:value={orderDraft.total}
                {...fieldErrorAttrs(Boolean(orderError) && orderInvalid === "total", orderErrorId)}
              />
            </label>
            <label class="stack">
              Shipping ({sym})
              <input
                id="new-order-shipping"
                class="field"
                inputmode={inputMode}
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
                inputmode={inputMode}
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
                inputmode={inputMode}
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
      {#if loadingMoreOrders || searchPending}
        <li class="settings-row">
          <span class="settings-row-hint">{orderFilterActive ? "Searching orders…" : "Loading orders…"}</span>
        </li>
      {:else if ordersLoadError}
        <li class="settings-row settings-row-wrap">
          <p class="note note-error flex-[1_1_16rem] text-ui" aria-hidden="true">
            {orderFilterActive ? `Couldn’t search orders: ${ordersLoadError}` : `Couldn’t load orders: ${ordersLoadError}`}
          </p>
          <div class="settings-row-control">
            <button bind:this={retryOrdersBtn} type="button" class="btn btn-small btn-quiet" aria-disabled={loadingMoreOrders || undefined} onclick={(e) => void retryOrdersSearch(e.currentTarget)}>
              {orderFilterActive ? "Retry search" : "Retry"}
            </button>
            {#if orderFilterActive}
              <button type="button" class="btn btn-small btn-quiet" onclick={clearOrderFilters}>
                Clear filters
              </button>
            {/if}
          </div>
        </li>
      {:else if orderFilterActive}
        <li class="settings-row settings-row-wrap">
          <span class="settings-row-hint">No orders match.</span>
          <div class="settings-row-control">
            <button type="button" class="btn btn-small btn-quiet" onclick={clearOrderFilters}>
              Clear filters
            </button>
          </div>
        </li>
      {:else}
        <li class="settings-row">
          <span class="settings-row-hint">No orders yet.</span>
        </li>
      {/if}
    {/if}
  </ul>
  {#if hasMore && !showEmptyOrdersError}<button bind:this={loadMoreOrdersBtn} type="button" class="row-action mt-2" aria-disabled={loadingMoreOrders || undefined} onclick={() => void loadMoreOrders()}>
      {loadingMoreOrders ? "Loading…" : "Show more orders"}
    </button>{:else if !orderFilterActive && displayedOrders.length > 12}<button bind:this={toggleAllOrdersBtn} type="button" class="row-action mt-2" onclick={() => (showAllOrders = !showAllOrders)}>
      {showAllOrders ? "Show fewer" : `Show all ${displayedOrders.length}`}
    </button>{/if}
  <div class={["flex flex-wrap items-center gap-x-3 gap-y-1", ordersLoadError && !showEmptyOrdersError ? "mt-2" : ""]}>
    <LiveStatus
      message={ordersLoadError ? (orderFilterActive ? `Couldn’t search orders: ${ordersLoadError}` : `Couldn’t load older orders: ${ordersLoadError}`) : ""}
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
        openOnFocus={editing === "new"}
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
        <input id="sub-price" class="field" inputmode={inputMode} bind:value={draft.price} {...fieldErrorAttrs(Boolean(error) && invalid === "price", errorId)} />
      </label>
      <label class="stack">
        Shipping ({sym})
        <input id="sub-shipping" class="field" inputmode={inputMode} bind:value={draft.shipping} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "shipping", errorId)} />
      </label>
      <label class="stack">
        Tax ({sym})
        <input id="sub-tax" class="field" inputmode={inputMode} bind:value={draft.tax} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "tax", errorId)} />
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
