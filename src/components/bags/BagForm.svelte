<script lang="ts">
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { demo, navigate } from "../../lib/client";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import Icon from "../Icon.svelte";
  import DateInput from "../DateInput.svelte";
  import { formatShortDate } from "../../lib/ui";
  import { isIsoDate } from "../../shared/dates";
  import { AGTRON_RANGE, ROAST_LEVEL_LABEL, ROAST_LEVELS, type RoastLevel } from "../../shared/rest-window";
  import { findRoaster } from "../../shared/roaster-catalog";
  import { foldText, sameText } from "../../shared/text-values";
  import Picker from "./Picker.svelte";
  import { formatMoney, moneyInput, orderPartsError, parseMoney } from "../../shared/cost";
  import type { OrderChoices } from "../../lib/db/pricing";
  import type { OrderChoice } from "../../shared/schemas";
  import type { BagSubmit, BagValues, InitialOrder, PickerLists } from "./types";

  interface Props {
    initial: BagValues;
    lists: PickerLists;
    today: string;
    /** Roast date of the most recently added bag, offered as a quick preset when bulk-entering. */
    lastRoastDate?: string | null;
    frozen?: boolean;
    /** A new bag: offers freezing on arrival and asks before saving without a roast date. */
    adding?: boolean;
    submitLabel: string;
    submit: (values: BagSubmit) => Promise<string | null>;
    /** The Order field's choices; null hides it (price tracking off). */
    pricing?: OrderChoices | null;
    initialOrder?: InitialOrder;
    /** Shows the Agtron field; the stored value is kept either way. */
    agtron?: boolean;
    /** Rest windows are on in Settings. */
    rest?: boolean;
    onCancel?: () => void;
    cancelHref?: string;
    suppressUnload?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
    /** When set, persists unsaved form state in sessionStorage under this key. */
    draftKey?: string | null;
    footerRight?: Snippet;
  }

  let {
    initial,
    lists,
    today,
    lastRoastDate = null,
    frozen = false,
    adding = false,
    submitLabel,
    submit,
    onCancel,
    cancelHref,
    suppressUnload = false,
    onDirtyChange,
    draftKey = null,
    footerRight,
    pricing = null,
    initialOrder = { order_id: null, item_cents: null },
    agtron: showAgtron = false,
    rest: restOn = false,
  }: Props = $props();

  const recentRoastDate = $derived(lastRoastDate && isIsoDate(lastRoastDate) && lastRoastDate < today ? lastRoastDate : null);
  const formId = $props.id();
  let values = $state<BagValues>(untrack(() => structuredClone(initial)));
  let amount = $state(untrack(() => String(initial.amount_g)));
  let busy = $state(false);
  let allowUnload = false;
  let error = $state("");
  let fieldError = $state<"name" | "amount" | "roast_date" | "product_url" | "agtron" | "rest_days" | "order_seller" | "order_total" | "order_extra" | "item_price" | null>(
    null,
  );
  let confirmDiscard = $state(false);
  let freezeOnArrival = $state(false);
  let askRoastDate = $state(false);
  let skipRoastDate = false;
  let draftRestored = $state(false);
  let draftReady = $state(false);

  let formEl: HTMLFormElement;
  let nameInput: HTMLInputElement;
  let roastDateInput = $state<HTMLInputElement>();
  let amountInput: HTMLInputElement;
  let urlInput: HTMLInputElement;
  let agtronInput: HTMLInputElement;
  let restInput: HTMLInputElement;
  let totalInput = $state<HTMLInputElement>();
  let itemInput = $state<HTMLInputElement>();
  let sellerBox = $state<HTMLDivElement>();
  let extrasBox = $state<HTMLDivElement>();
  let badExtras = $state<string[]>([]);

  const initialOrderKey = untrack(() => (initialOrder.order_id ? `order:${initialOrder.order_id}` : "none"));
  let orderKey = $state(initialOrderKey);
  let orderSeller = $state<string | null>(null);
  let orderDate = $state(untrack(() => today));
  let orderDateDefault = untrack(() => today);
  $effect(() => {
    const next = today;
    untrack(() => {
      if (orderDate === orderDateDefault) orderDate = next;
      orderDateDefault = next;
    });
  });
  let orderTotal = $state("");
  let orderShipping = $state("");
  let orderTax = $state("");
  let orderDiscount = $state("");
  let itemPrice = $state(untrack(() => moneyInput(initialOrder.item_cents)));
  const sellerOptions = $derived((pricing?.sellers ?? []).map((name) => ({ name })));
  const pickedSubscription = $derived(
    orderKey.startsWith("sub:") ? pricing?.subscriptions.find((s) => `sub:${s.id}` === orderKey) : undefined,
  );
  const creatingOrder = $derived(orderKey === "new" || orderKey.startsWith("sub:"));

  function chooseOrder(key: string) {
    orderKey = key;
    if (fieldError?.startsWith("order") || fieldError === "item_price") clearFieldError(fieldError);
    const sub = pricing?.subscriptions.find((s) => `sub:${s.id}` === key);
    if (sub) {
      orderTotal = moneyInput(sub.box_cents);
      orderShipping = moneyInput(sub.shipping_cents || null);
      orderTax = moneyInput(sub.tax_cents || null);
      orderDiscount = "";
      orderDate = today;
    } else if (key === "new") {
      orderTotal = orderShipping = orderTax = orderDiscount = "";
      orderDate = today;
    }
  }

  const pricingSnapshot = () =>
    pricing
      ? JSON.stringify(
          creatingOrder
            ? [orderKey, itemPrice, orderSeller, orderDate, orderTotal, orderShipping, orderTax, orderDiscount]
            : [orderKey, itemPrice],
        )
      : "";
  const initialPricing = untrack(() => (pricing ? JSON.stringify([initialOrderKey, moneyInput(initialOrder.item_cents)]) : ""));

  const states = [
    { value: "sealed", label: "Sealed", tone: "blue" },
    { value: "open", label: "Open", tone: "green" },
    { value: "empty", label: "Empty", tone: "gray" },
  ] as const;

  const caffeineLevels = [
    { value: "regular", label: "Regular" },
    { value: "low_caf", label: "Low-caf" },
    { value: "decaf", label: "Decaf" },
  ] as const;

  const decafMethods = ["Sugarcane EA", "Ethyl Acetate", "Swiss Water", "Mountain Water", "CO₂"];
  const lowCafReasons = ["Low-caf variety", "Species (Eugenioides)", "Half-caf blend", "Laurina", "Aramosa", "Blend"];

  let decafMethod = $state(untrack(() => initial.decaf_method ?? ""));
  let lowCafReason = $state(untrack(() => initial.low_caf_reason ?? ""));
  let productUrl = $state(untrack(() => initial.product_url ?? ""));
  let agtron = $state(untrack(() => (initial.agtron == null ? "" : String(initial.agtron))));
  let restDays = $state(untrack(() => (initial.rest_days == null ? "" : String(initial.rest_days))));

  const extraCount = (v: BagValues) =>
    [
      v.caffeine !== "regular",
      v.region,
      v.producer,
      v.farm,
      showAgtron && v.agtron != null,
      restOn && v.rest_days != null,
      v.product_url,
      v.processing.length,
      v.varietals.length,
    ].filter(Boolean).length;
  let moreOpen = $state(untrack(() => extraCount(initial) > 0));
  const filledExtras = $derived(
    extraCount({
      ...values,
      product_url: productUrl.trim() || null,
      agtron: agtron.trim() ? 0 : null,
      rest_days: restDays.trim() ? 0 : null,
    }),
  );

  async function revealMore() {
    moreOpen = true;
    await tick();
  }

  const knownRoaster = $derived(lists.roasters.find((r) => r.name.toLowerCase() === values.roaster?.toLowerCase()));
  const roasterRest = $derived(knownRoaster ? (knownRoaster.rest_days ?? null) : (findRoaster(values.roaster)?.rest_days ?? null));

  // A level filled in from the roaster follows later roaster changes until the user picks one.
  let levelFromRoaster = $state(false);
  let lastRoaster = untrack(() => initial.roaster);
  $effect(() => {
    const roaster = values.roaster;
    if (roaster === lastRoaster) return;
    lastRoaster = roaster;
    untrack(() => {
      if (values.roast_level !== null && !levelFromRoaster) return;
      const level = findRoaster(roaster)?.level ?? null;
      values.roast_level = level;
      levelFromRoaster = level !== null;
    });
  });
  const regionOptions = $derived.by(() => {
    const seen = new Set<string>();
    return lists.regions.filter((r) => {
      const key = foldText(r.name);
      if ((values.origin && r.origin && !sameText(r.origin, values.origin)) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

  // A region picked for one origin is cleared when the origin changes to one it isn't known under.
  let lastOrigin = untrack(() => initial.origin);
  $effect(() => {
    const origin = values.origin;
    if (!origin || sameText(origin, lastOrigin)) return;
    const previous = lastOrigin;
    lastOrigin = origin;
    untrack(() => {
      if (!previous || !values.region) return;
      const knownBefore = lists.regions.some((r) => sameText(r.name, values.region) && sameText(r.origin, previous));
      const knownNow = lists.regions.some((r) => sameText(r.name, values.region) && sameText(r.origin, origin));
      if (knownBefore && !knownNow) values.region = null;
    });
  });

  const agtronLevel = $derived.by(() => {
    const n = Number(agtron);
    if (!agtron.trim() || !Number.isFinite(n)) return null;
    return ROAST_LEVELS.find((l) => n >= AGTRON_RANGE[l][0]) ?? "dark";
  });

  function wholeOrNull(text: string, max: number): number | null | undefined {
    const t = text.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : undefined;
  }

  const initialSnapshot = untrack(() =>
    JSON.stringify({
      ...initial,
      amount_g: String(initial.amount_g),
      roast_date: initial.roast_date ?? "",
      decaf_method: initial.decaf_method ?? "",
      low_caf_reason: initial.low_caf_reason ?? "",
      product_url: initial.product_url ?? "",
      agtron: initial.agtron == null ? "" : String(initial.agtron),
      rest_days: initial.rest_days == null ? "" : String(initial.rest_days),
    }),
  );

  const dirty = $derived(
    JSON.stringify({
      ...values,
      amount_g: amount,
      roast_date: values.roast_date || "",
      decaf_method: decafMethod,
      low_caf_reason: lowCafReason,
      product_url: productUrl,
      agtron,
      rest_days: restDays,
    }) !== initialSnapshot ||
      pricingSnapshot() !== initialPricing ||
      freezeOnArrival,
  );

  function clearStoredDraft() {
    if (!draftKey) return;
    try {
      sessionStorage.removeItem(draftKey);
    } catch {}
  }

  function clearDraft() {
    values = structuredClone(initial);
    amount = String(initial.amount_g);
    decafMethod = initial.decaf_method ?? "";
    lowCafReason = initial.low_caf_reason ?? "";
    productUrl = initial.product_url ?? "";
    agtron = initial.agtron == null ? "" : String(initial.agtron);
    restDays = initial.rest_days == null ? "" : String(initial.rest_days);
    freezeOnArrival = false;
    orderKey = initialOrderKey;
    orderSeller = null;
    orderDate = today;
    orderTotal = "";
    orderShipping = "";
    orderTax = "";
    orderDiscount = "";
    itemPrice = moneyInput(initialOrder.item_cents);
    lastRoaster = values.roaster;
    lastOrigin = values.origin;
    moreOpen = extraCount(initial) > 0;
    confirmDiscard = false;
    askRoastDate = false;
    error = "";
    fieldError = null;
    draftRestored = false;
    clearStoredDraft();
  }

  onMount(() => {
    if (draftKey) {
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) {
          const saved = JSON.parse(raw) as Record<string, unknown>;
          if (saved && typeof saved.values === "object" && saved.values !== null) {
            values = { ...structuredClone(initial), ...(saved.values as Partial<BagValues>) };
            lastRoaster = values.roaster;
            lastOrigin = values.origin;
            if (typeof saved.amount === "string") amount = saved.amount;
            if (typeof saved.decafMethod === "string") decafMethod = saved.decafMethod;
            if (typeof saved.lowCafReason === "string") lowCafReason = saved.lowCafReason;
            if (typeof saved.productUrl === "string") productUrl = saved.productUrl;
            if (typeof saved.agtron === "string") agtron = saved.agtron;
            if (typeof saved.restDays === "string") restDays = saved.restDays;
            if (typeof saved.freezeOnArrival === "boolean") freezeOnArrival = saved.freezeOnArrival;
            if (pricing && typeof saved.orderKey === "string") {
              const validOrderKey =
                saved.orderKey === "none" ||
                saved.orderKey === "new" ||
                pricing.orders.some((o) => `order:${o.id}` === saved.orderKey) ||
                pricing.subscriptions.some((s) => `sub:${s.id}` === saved.orderKey);
              if (validOrderKey) {
                orderKey = saved.orderKey;
                if (typeof saved.orderSeller === "string" || saved.orderSeller === null) orderSeller = saved.orderSeller;
                if (typeof saved.orderDate === "string") orderDate = saved.orderDate;
                if (typeof saved.orderTotal === "string") orderTotal = saved.orderTotal;
                if (typeof saved.orderShipping === "string") orderShipping = saved.orderShipping;
                if (typeof saved.orderTax === "string") orderTax = saved.orderTax;
                if (typeof saved.orderDiscount === "string") orderDiscount = saved.orderDiscount;
                if (typeof saved.itemPrice === "string") itemPrice = saved.itemPrice;
              }
            }
            if (filledExtras > 0) moreOpen = true;
            draftRestored = true;
          }
        }
      } catch {
        clearStoredDraft();
      }
    }
    draftReady = true;
  });

  $effect(() => {
    if (!draftReady || !draftKey) return;
    if (!dirty) {
      clearStoredDraft();
      return;
    }
    const payload = {
      values: $state.snapshot(values),
      amount,
      decafMethod,
      lowCafReason,
      productUrl,
      agtron,
      restDays,
      freezeOnArrival,
      ...(pricing && {
        orderKey,
        orderSeller,
        orderDate,
        orderTotal,
        orderShipping,
        orderTax,
        orderDiscount,
        itemPrice,
      }),
    };
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(payload));
    } catch {}
  });

  $effect(() => {
    onDirtyChange?.(dirty);
    if (!dirty) {
      confirmDiscard = false;
      draftRestored = false;
    }
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload && !suppressUnload));

  function handleCancel() {
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      return;
    }
    clearStoredDraft();
    if (onCancel) {
      onCancel();
    } else if (cancelHref) {
      allowUnload = true;
      if (!demo && location.pathname === "/add" && history.state?.index > 0) history.back();
      else navigate(cancelHref);
    }
  }

  const boxName = (seller: string) => (/box$/i.test(seller) ? seller : `${seller} box`);

  $effect(() => {
    if (orderSeller?.trim()) untrack(() => clearFieldError("order_seller"));
  });

  function clearFieldError(field: NonNullable<typeof fieldError>) {
    if (fieldError === field) {
      fieldError = null;
      error = "";
    }
  }

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    const grams = Number(amount);
    if (!values.name.trim()) {
      fieldError = "name";
      error = "Give the bag a name.";
      nameInput?.focus();
      return;
    }
    if (!Number.isInteger(grams) || grams <= 0) {
      fieldError = "amount";
      error = "Weight needs to be a whole number of grams.";
      amountInput?.focus();
      return;
    }
    if (values.roast_date && values.roast_date > today) {
      fieldError = "roast_date";
      error = "The roast date can’t be in the future.";
      roastDateInput?.focus();
      return;
    }
    const trimmedUrl = productUrl.trim();
    if (trimmedUrl && !/^https?:\/\/.+/i.test(trimmedUrl)) {
      fieldError = "product_url";
      error = "Product URL needs to start with http:// or https://.";
      await revealMore();
      urlInput?.focus();
      return;
    }
    const agtronValue = wholeOrNull(agtron, 150);
    if (agtronValue === undefined) {
      fieldError = "agtron";
      error = "Agtron needs to be a whole number from 0 to 150.";
      await revealMore();
      agtronInput?.focus();
      return;
    }
    const restValue = wholeOrNull(restDays, 365);
    if (restValue === undefined) {
      fieldError = "rest_days";
      error = "Rest needs to be a whole number of days, up to 365.";
      await revealMore();
      restInput?.focus();
      return;
    }
    let order: OrderChoice | undefined;
    let itemCents: number | null | undefined;
    if (pricing) {
      if (orderKey === "none") order = { kind: "none" };
      else if (orderKey.startsWith("order:")) order = { kind: "existing", id: Number(orderKey.slice(6)) };
      else {
        const seller = pickedSubscription ? null : orderSeller?.trim() || null;
        if (!pickedSubscription && !seller) {
          fieldError = "order_seller";
          error = "Name the shop or roaster you paid.";
          sellerBox?.querySelector("input")?.focus();
          return;
        }
        const total = parseMoney(orderTotal);
        if (total == null) {
          fieldError = "order_total";
          error = total === null ? "Enter what the order cost in total." : "Total needs to be an amount like 64 or 64.50, with no minus sign.";
          totalInput?.focus();
          return;
        }
        const extras = [orderShipping, orderTax, orderDiscount].map(parseMoney);
        const bad = extras.findIndex((v) => v === undefined);
        if (bad >= 0) {
          fieldError = "order_extra";
          error = `${["Shipping", "Tax", "Discount"][bad]} needs to be an amount like 6 or 6.50.`;
          badExtras = [["shipping", "tax", "discount"][bad]];
          extrasBox?.querySelectorAll("input")[bad]?.focus();
          return;
        }
        const [shipping, tax, discount] = (extras as (number | null)[]).map((v) => v ?? 0);
        const parts = orderPartsError(total, shipping, tax, discount);
        if (parts) {
          fieldError = "order_extra";
          error = parts;
          badExtras = ["shipping", "tax"];
          extrasBox?.querySelector("input")?.focus();
          return;
        }
        order = {
          kind: "new",
          seller,
          subscription_id: pickedSubscription?.id ?? null,
          ordered_on: orderDate || today,
          total_cents: total,
          shipping_cents: shipping,
          tax_cents: tax,
          discount_cents: discount,
        };
      }
      itemCents = orderKey === "none" ? null : parseMoney(itemPrice);
      if (itemCents === undefined) {
        fieldError = "item_price";
        error = "Item price needs to be an amount like 22 or 22.50.";
        itemInput?.focus();
        return;
      }
    }
    const dateSkipped = skipRoastDate;
    skipRoastDate = false;
    if (!values.roast_date && (adding || initial.roast_date) && !dateSkipped) {
      error = "";
      fieldError = null;
      askRoastDate = true;
      roastDateInput?.focus();
      return;
    }
    busy = true;
    allowUnload = true;
    error = "";
    fieldError = null;
    try {
      const message = await submit({
        ...(order && { order, item_cents: itemCents }),
        ...(adding && freezeOnArrival && values.state !== "empty" && { frozen: true }),
        ...$state.snapshot(values),
        name: values.name.trim(),
        decaf_method: values.caffeine === "regular" ? null : decafMethod.trim() || null,
        low_caf_reason: values.caffeine === "low_caf" ? lowCafReason.trim() || null : null,
        product_url: trimmedUrl || null,
        amount_g: grams,
        roast_date: values.roast_date || null,
        agtron: agtronValue,
        rest_days: restValue,
      });
      if (message) {
        allowUnload = false;
        error = message;
      } else {
        clearStoredDraft();
      }
    } catch (err) {
      allowUnload = false;
      error = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      busy = false;
    }
  }

  function saveWithoutDate() {
    skipRoastDate = true;
    askRoastDate = false;
    formEl.requestSubmit();
  }

  function addRoastDate() {
    askRoastDate = false;
    roastDateInput?.focus();
    try {
      roastDateInput?.showPicker();
    } catch {}
  }
</script>

<form bind:this={formEl} class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4" {onsubmit} novalidate>
  {#if draftRestored}
    <div class="col-span-full flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-sunken px-3 py-2 font-ui text-[0.85rem] text-muted" role="status">
      <span>Draft restored from your last session.</span>
      <button
        type="button"
        class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui font-medium text-ink underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-1"
        onclick={clearDraft}
      >
        Clear draft
      </button>
    </div>
  {/if}
  <div class="stack col-span-full">
    <div class="flex items-baseline justify-between gap-2">
      <label for={`${formId}-name`}>Name</label>
      <span class="text-[0.82rem] text-muted">Required</span>
    </div>
    <input
      id={`${formId}-name`}
      bind:this={nameInput}
      class="field"
      bind:value={values.name}
      required
      autocapitalize="words"
      placeholder="e.g. Kamwangi AA"
      aria-invalid={fieldError === "name" ? "true" : undefined}
      aria-describedby={fieldError === "name" ? `${formId}-name-error` : undefined}
      oninput={() => clearFieldError("name")}
    />
    {#if fieldError === "name" && error}
      <p id={`${formId}-name-error`} class="note note-error" role="alert">{error}</p>
    {/if}
  </div>

  <div class="col-span-full grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-3">
    <div class="grid min-w-0 content-start gap-1.5">
      <div class="stack">
        <div class="flex items-baseline justify-between gap-2">
          <label for={`${formId}-roast-date`}>Roast date</label>
          <span class="text-[0.82rem] text-muted">Recommended</span>
        </div>
        <DateInput
          id={`${formId}-roast-date`}
          bind:ref={roastDateInput}
          class="field pr-2"
          max={today}
          bind:value={values.roast_date}
          aria-invalid={fieldError === "roast_date" ? "true" : undefined}
          aria-describedby={fieldError === "roast_date" ? `${formId}-roast-date-error` : askRoastDate && !values.roast_date ? `${formId}-roast-date-ask` : undefined}
          oninput={() => {
            askRoastDate = false;
            clearFieldError("roast_date");
          }}
        />
        {#if fieldError === "roast_date" && error}
          <p id={`${formId}-roast-date-error`} class="note note-error" role="alert">{error}</p>
        {/if}
      </div>
      {#if adding}
        <div class="flex items-center gap-1 font-ui" role="group" aria-label="Roast date presets">
          <button
            type="button"
            aria-pressed={values.roast_date === today}
            class={`shrink-0 cursor-pointer whitespace-nowrap rounded border px-2.5 py-0.5 text-[0.82rem] transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:px-2.5 ${values.roast_date === today ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
            onclick={() => {
              values.roast_date = today;
              askRoastDate = false;
              clearFieldError("roast_date");
            }}
          >
            Today
          </button>
          {#if recentRoastDate}
            {@const recentLabel = formatShortDate(recentRoastDate, today)}
            <button
              type="button"
              aria-pressed={values.roast_date === recentRoastDate}
              aria-label={`Last bag: ${recentLabel}, most recently added roast date`}
              class={`min-w-0 flex-1 cursor-pointer truncate whitespace-nowrap rounded border px-2 py-0.5 text-[0.82rem] tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:px-2 ${values.roast_date === recentRoastDate ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
              onclick={() => {
                values.roast_date = recentRoastDate;
                askRoastDate = false;
                clearFieldError("roast_date");
              }}
            >
              Last bag: {recentLabel}
            </button>
          {/if}
          {#if values.roast_date}
            <button
              type="button"
              aria-label="Clear roast date"
              class="shrink-0 cursor-pointer whitespace-nowrap rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[0.82rem] text-muted transition-colors motion-reduce:transition-none hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2"
              onclick={() => {
                values.roast_date = "";
                askRoastDate = false;
                clearFieldError("roast_date");
              }}
            >
              Clear
            </button>
          {/if}
        </div>
      {/if}
      {#if askRoastDate && !values.roast_date}
        <div id={`${formId}-roast-date-ask`} class="grid gap-2 rounded-md border border-line bg-sunken p-3 font-ui" role="alert">
          <p class="m-0 text-[0.9rem] text-ink">Without a roast date, Off Roast can’t count how long this bag has rested.</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-small" onclick={addRoastDate}>Add date</button>
            <button type="button" class="btn btn-small btn-quiet" onclick={saveWithoutDate}>Save anyway</button>
          </div>
        </div>
      {/if}
    </div>
    <div class="grid min-w-0 content-start gap-1.5">
      <div class="stack">
        <div class="flex items-baseline justify-between gap-2">
          <label for={`${formId}-amount`}>Weight (g)</label>
          <span class="text-[0.82rem] text-muted">Required</span>
        </div>
        <input
          id={`${formId}-amount`}
          bind:this={amountInput}
          class="field tabular-nums"
          inputmode="numeric"
          pattern="[0-9]*"
          bind:value={amount}
          aria-invalid={fieldError === "amount" ? "true" : undefined}
          aria-describedby={fieldError === "amount" ? `${formId}-amount-error` : undefined}
          oninput={() => clearFieldError("amount")}
        />
        {#if fieldError === "amount" && error}
          <p id={`${formId}-amount-error`} class="note note-error" role="alert">{error}</p>
        {/if}
      </div>
      <div class="grid grid-cols-4 gap-1 font-ui" role="group" aria-label="Weight presets">
        {#each [100, 200, 250, 300] as preset (preset)}
          <button
            type="button"
            aria-pressed={amount === String(preset)}
            class={`cursor-pointer rounded border px-1 py-0.5 text-[0.82rem] tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:px-1.5 ${amount === String(preset) ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
            onclick={() => {
              amount = String(preset);
              clearFieldError("amount");
            }}
          >
            {preset}g
          </button>
        {/each}
      </div>
    </div>
  </div>

  <fieldset class="col-span-full m-0 border-0 p-0">
    <legend class="stack mb-[0.35rem] p-0">State</legend>
    {#if frozen}
      <p class="muted m-0">Frozen. Thaw it to change the state.</p>
    {:else}
      <div class="flex gap-[0.4rem]">
        {#each states as s (s.value)}
          <label
            class={`tone-${s.tone} grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.state === s.value ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
          >
            <input type="radio" name="state" value={s.value} bind:group={values.state} class="sr-only" />
            {s.label}
          </label>
        {/each}
      </div>
      {#if adding && values.state !== "empty"}
        <label class="mt-2 flex w-fit cursor-pointer items-center gap-2 font-ui text-[0.9rem] text-ink pointer-coarse:min-h-11">
          <input type="checkbox" class="size-4 cursor-pointer" bind:checked={freezeOnArrival} />
          Freeze on arrival
        </label>
        {#if freezeOnArrival}
          <p class="muted m-0 text-[0.82rem]">Goes in the freezer today. Rest pauses until you thaw it.</p>
        {/if}
      {/if}
    {/if}
  </fieldset>

  <div class="col-span-full grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
    <Picker label="Roaster" options={lists.roasters} bind:value={values.roaster} />
    <Picker label="Origin" options={lists.origins} bind:value={values.origin} />
  </div>

  <div class="stack col-span-full">
    <label for={`${formId}-roast-level`}>Roast level</label>
    <select
      id={`${formId}-roast-level`}
      class="field"
      value={values.roast_level ?? ""}
      onchange={(e) => {
        values.roast_level = (e.currentTarget.value || null) as RoastLevel | null;
        levelFromRoaster = false;
      }}
    >
      <option value="">{restOn ? "None (hide rest window)" : "None"}</option>
      {#each ROAST_LEVELS as level (level)}
        <option value={level}>{ROAST_LEVEL_LABEL[level]}</option>
      {/each}
    </select>
    {#if (levelFromRoaster && values.roaster) || restOn}
      <small class="muted">
        {levelFromRoaster && values.roaster
          ? `Typical for ${values.roaster}.${restOn ? " Sets the rest window." : ""}`
          : "Sets the rest window."}
      </small>
    {/if}
  </div>

  <div class="col-span-full">
    <Picker label="Tasting notes" options={lists.tasting_notes} multiple colored casing="sentence" bind:value={values.tasting_notes} />
  </div>

  <details class="group col-span-full" bind:open={moreOpen}>
    <summary class="muted inline-flex cursor-pointer items-center gap-1 text-[0.9rem] hover:text-ink pointer-coarse:min-h-11">
      <span class="inline-flex group-open:rotate-180"><Icon name="caret-down" size={14} /></span>
      <span>{filledExtras > 0 ? `More details (${filledExtras})` : "More details"}</span>
    </summary>
    <div class="mt-4 grid gap-5">
      <div class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4">
        <p class="col-span-full m-0 font-ui text-[0.82rem] font-medium text-muted">Coffee</p>
        <fieldset class="col-span-full m-0 border-0 p-0">
          <legend class="stack mb-[0.35rem] p-0">Caffeine</legend>
          <div class="flex gap-[0.4rem]">
            {#each caffeineLevels as c (c.value)}
              <label
                class={`grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.caffeine === c.value ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
              >
                <input type="radio" name="caffeine" value={c.value} bind:group={values.caffeine} class="sr-only" />
                {c.label}
              </label>
            {/each}
          </div>
        </fieldset>

        {#if values.caffeine !== "regular"}
          <div class="col-span-full grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
            {#if values.caffeine === "low_caf"}
              <label class="stack">
                Reason for low-caf
                <input
                  class="field"
                  list={`${formId}-low-caf-reasons`}
                  bind:value={lowCafReason}
                  placeholder="e.g. Low-caf variety"
                />
                <datalist id={`${formId}-low-caf-reasons`}>
                  {#each lowCafReasons as r (r)}<option value={r}></option>{/each}
                </datalist>
              </label>
            {/if}
            <label class="stack">
              Decaf process
              <input
                class="field"
                list={`${formId}-decaf-methods`}
                bind:value={decafMethod}
                placeholder="e.g. Sugarcane EA"
              />
              <datalist id={`${formId}-decaf-methods`}>
                {#each decafMethods as m (m)}<option value={m}></option>{/each}
              </datalist>
            </label>
          </div>
        {/if}

        <div class="col-span-full">
          <Picker label="Process" options={lists.processing} multiple casing="title" bind:value={values.processing} />
        </div>
        <div class="col-span-full">
          <Picker label="Variety" options={lists.varietals} multiple casing="title" bind:value={values.varietals} />
        </div>
      </div>

      <div class="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-4 border-t border-line pt-4">
        <p class="col-span-full m-0 font-ui text-[0.82rem] font-medium text-muted">Provenance</p>
        <Picker label="Region" options={regionOptions} placeholder="e.g. Kirinyaga" bind:value={values.region} />
        <Picker label="Producer" options={lists.producers} placeholder="e.g. New Ngariama FCS" bind:value={values.producer} />
        <Picker label="Farm or station" options={lists.farms} placeholder="e.g. Kamwangi Factory" bind:value={values.farm} />
      </div>

      <div class="grid grid-cols-1 gap-4 border-t border-line pt-4">
        <p class="m-0 font-ui text-[0.82rem] font-medium text-muted">Roast & link</p>
        {#if showAgtron || restOn}
          <div class="grid grid-cols-1 gap-3 *:min-w-0 sm:grid-cols-2">
            {#if showAgtron}<div class="stack content-start">
              <label for={`${formId}-agtron`}>Agtron (ground)</label>
              <input
                id={`${formId}-agtron`}
                bind:this={agtronInput}
                class="field tabular-nums placeholder:normal-nums"
                inputmode="numeric"
                pattern="[0-9]*"
                bind:value={agtron}
                placeholder="e.g. 95–107"
                aria-invalid={fieldError === "agtron" ? "true" : undefined}
                aria-describedby={fieldError === "agtron" ? `${formId}-agtron-error` : undefined}
                oninput={() => clearFieldError("agtron")}
              />
              {#if fieldError === "agtron" && error}
                <p id={`${formId}-agtron-error`} class="note note-error" role="alert">{error}</p>
              {:else if agtronLevel && agtronLevel !== values.roast_level}
                <small class="muted flex flex-wrap items-center gap-x-1.5">
                  <span>Reads as {ROAST_LEVEL_LABEL[agtronLevel].toLowerCase()}{values.roast_level || !restOn ? "." : ". A rest window needs a roast level."}</span>
                  <button
                    type="button"
                    class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-ink underline pointer-coarse:min-h-11 pointer-coarse:px-1"
                    onclick={() => {
                      values.roast_level = agtronLevel;
                      levelFromRoaster = false;
                    }}
                  >
                    Use it
                  </button>
                </small>
              {:else}
                <small class="muted">Ground Agtron (25–135, higher is lighter){restOn ? " nudges the window" : ""}.</small>
              {/if}
            </div>{/if}
            {#if restOn}<div class="stack content-start">
              <label for={`${formId}-rest`}>Rest (days)</label>
              <input
                id={`${formId}-rest`}
                bind:this={restInput}
                class="field tabular-nums placeholder:normal-nums"
                inputmode="numeric"
                pattern="[0-9]*"
                bind:value={restDays}
                placeholder={`e.g. ${roasterRest ?? 14}`}
                aria-invalid={fieldError === "rest_days" ? "true" : undefined}
                aria-describedby={fieldError === "rest_days" ? `${formId}-rest-error` : undefined}
                oninput={() => clearFieldError("rest_days")}
              />
              {#if fieldError === "rest_days" && error}
                <p id={`${formId}-rest-error`} class="note note-error" role="alert">{error}</p>
              {:else if restDays.trim() && !values.roast_level}
                <small class="font-medium text-accent">Choose a roast level above to show a rest window for this bag.</small>
              {:else}
                <small class="muted">
                  {roasterRest != null
                    ? `${values.roaster} suggests ${roasterRest} days. Fill in only if this bag says otherwise.`
                    : "Only if the bag says something different."}
                </small>
              {/if}
            </div>{/if}
          </div>
        {/if}

        <div class="stack">
          <label for={`${formId}-url`}>Product URL</label>
          <input
            id={`${formId}-url`}
            bind:this={urlInput}
            class="field"
            type="url"
            bind:value={productUrl}
            placeholder="e.g. https://roaster.com/products/kamwangi"
            aria-invalid={fieldError === "product_url" ? "true" : undefined}
            aria-describedby={fieldError === "product_url" ? `${formId}-url-error` : undefined}
            oninput={() => clearFieldError("product_url")}
          />
          {#if fieldError === "product_url" && error}
            <p id={`${formId}-url-error`} class="note note-error" role="alert">{error}</p>
          {:else}
            <small class="muted">Off Roast fetches and caches the product photo from this page.</small>
          {/if}
        </div>
      </div>
    </div>
  </details>

  {#if pricing}
    <div class="col-span-full grid gap-3">
      <div class="stack">
        <label for={`${formId}-order`}>Order</label>
        <select id={`${formId}-order`} class="field" value={orderKey} onchange={(e) => chooseOrder(e.currentTarget.value)}>
          <option value="none">None (no price)</option>
          {#if pricing.orders.length > 0}
            <optgroup label="Open boxes and recent orders">
              {#each pricing.orders as o (o.id)}<option value={`order:${o.id}`}>{o.label}: {o.summary}</option>{/each}
            </optgroup>
          {/if}
          {#if pricing.subscriptions.length > 0}
            <optgroup label="New box from a subscription">
              {#each pricing.subscriptions as s (s.id)}<option value={`sub:${s.id}`}>
                  {boxName(s.seller)} ({s.bags_per_box} bags, {formatMoney(s.box_cents, { whole: true })})
                </option>{/each}
            </optgroup>
          {/if}
          <option value="new">New order…</option>
        </select>
        <small class="muted">
          {orderKey === "none"
            ? "A bag’s cost is its share of what the order charged."
            : pickedSubscription
              ? "Starts this month’s box. Change the total if this month’s charge was different."
              : orderKey === "new"
                ? "One bag or several: add the rest with “Add another from this order” after saving."
                : "This bag shares the order’s total with the other bags in it."}
        </small>
      </div>

      {#if creatingOrder}
        <div class="grid grid-cols-1 gap-3 rounded-md border border-line bg-sunken/50 p-3 *:min-w-0 sm:grid-cols-2">
          {#if !pickedSubscription}
            <div class="col-span-full grid gap-[0.35rem]" bind:this={sellerBox}>
              <Picker
                label="Seller"
                options={sellerOptions}
                placeholder="Shop or roaster you paid"
                invalid={fieldError === "order_seller"}
                describedBy={fieldError === "order_seller" ? `${formId}-order-seller-error` : undefined}
                bind:value={orderSeller}
              />
              {#if fieldError === "order_seller" && error}
                <p id={`${formId}-order-seller-error`} class="note note-error" role="alert">{error}</p>
              {/if}
            </div>
          {/if}
          <label class="stack content-start">
            {pickedSubscription ? "Box month" : "Order date"}
            <DateInput class="field pr-2" max={today} bind:value={orderDate} />
          </label>
          <div class="stack content-start">
            <label for={`${formId}-order-total`}>Total charged ($)</label>
            <input
              id={`${formId}-order-total`}
              bind:this={totalInput}
              class="field"
              inputmode="decimal"
              bind:value={orderTotal}
              aria-invalid={fieldError === "order_total" ? "true" : undefined}
              aria-describedby={fieldError === "order_total" ? `${formId}-order-total-error` : undefined}
              oninput={() => clearFieldError("order_total")}
            />
            {#if fieldError === "order_total" && error}
              <p id={`${formId}-order-total-error`} class="note note-error" role="alert">{error}</p>
            {:else}
              <small class="muted">Everything your card was charged.</small>
            {/if}
          </div>
          <div class="col-span-full grid grid-cols-1 gap-2 min-[24rem]:grid-cols-3" bind:this={extrasBox}>
            {#each [["Shipping ($)", "shipping"], ["Tax ($)", "tax"], ["Discount ($)", "discount"]] as const as [label, key] (key)}
              <label class="stack">
                {label}
                {#if key === "shipping"}<input class="field" inputmode="decimal" bind:value={orderShipping} placeholder="0.00" aria-invalid={fieldError === "order_extra" && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldError === "order_extra" && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />
                {:else if key === "tax"}<input class="field" inputmode="decimal" bind:value={orderTax} placeholder="0.00" aria-invalid={fieldError === "order_extra" && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldError === "order_extra" && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />
                {:else}<input class="field" inputmode="decimal" bind:value={orderDiscount} placeholder="0.00" aria-invalid={fieldError === "order_extra" && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldError === "order_extra" && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />{/if}
              </label>
            {/each}
            {#if fieldError === "order_extra" && error}
              <p id={`${formId}-order-extra-error`} class="note note-error col-span-full" role="alert">{error}</p>
            {/if}
          </div>
        </div>
      {/if}

      {#if orderKey !== "none"}
        <div class="stack max-w-[16rem]">
          <label for={`${formId}-item-price`}>Item price ($)</label>
          <input
            id={`${formId}-item-price`}
            bind:this={itemInput}
            class="field"
            inputmode="decimal"
            bind:value={itemPrice}
            placeholder="0.00"
            aria-invalid={fieldError === "item_price" ? "true" : undefined}
            aria-describedby={fieldError === "item_price" ? `${formId}-item-price-error` : undefined}
            oninput={() => clearFieldError("item_price")}
          />
          {#if fieldError === "item_price" && error}
            <p id={`${formId}-item-price-error`} class="note note-error" role="alert">{error}</p>
          {:else}
            <small class="muted">This bag’s line on the receipt. When every bag has one, the total splits by these.</small>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <!-- On phones the bar spans the page and, when it ends the page, absorbs the space main keeps clear above the tab bar. -->
  <div
    class={`col-span-full mt-2 grid gap-[0.6rem] pt-2 max-md:sticky max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] max-md:z-10 max-md:-mx-5 max-md:border-t max-md:border-line max-md:bg-surface/95 max-md:px-5 max-md:pt-4 max-md:pb-3 max-md:backdrop-blur ${footerRight ? "" : "max-md:-mb-[calc(2.5rem-1px)]"}`}
  >
    {#if error && !fieldError}<p id={`${formId}-error`} class="note note-error" role="alert">{error}</p>{/if}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2 max-sm:w-full">
        {#if confirmDiscard && (onCancel || cancelHref)}
          <span class="font-ui text-[0.88rem] text-muted">Discard unsaved changes?</span>
          <button class="btn btn-small btn-danger" type="button" disabled={busy} onclick={handleCancel}>Discard</button>
          <button class="btn btn-small btn-quiet" type="button" disabled={busy} onclick={() => (confirmDiscard = false)}>Keep editing</button>
        {:else}
          <button class="btn max-sm:flex-1" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
          {#if onCancel || cancelHref}
            <button class="btn btn-quiet max-sm:flex-1" type="button" disabled={busy} onclick={handleCancel}>Cancel</button>
          {/if}
        {/if}
      </div>
    </div>
  </div>
  {#if footerRight}
    <div class="col-span-full flex justify-start md:justify-end">
      {@render footerRight()}
    </div>
  {/if}
</form>
