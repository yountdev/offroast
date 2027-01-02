<script lang="ts">
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { demo, navigate, onNavFailed, route } from "../../lib/client";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import DateInput from "../DateInput.svelte";
  import LiveStatus from "../LiveStatus.svelte";
  import { firstFocusable, focusAfterTick, restoreFocus } from "../../lib/focus";
  import { formatShortDate } from "../../lib/ui";
  import { hasBagIdentity } from "../../shared/bag-title";
  import { isIsoDate } from "../../shared/dates";
  import { AGTRON_RANGE, ROAST_LEVEL_LABEL, ROAST_LEVELS, type RoastLevel } from "../../shared/rest-window";
  import { findRoaster } from "../../shared/roaster-catalog";
  import { foldText, sameText } from "../../shared/text-values";
  import { DEFAULT_WEIGHT_PRESETS } from "../../shared/weights";
  import Picker from "./Picker.svelte";
  import Icon from "../Icon.svelte";
  import {
    currencySymbol,
    DEFAULT_CURRENCY,
    formatMoney,
    moneyInput,
    moneyInputMode,
    validateMoneyField,
    validateOrderMoney,
  } from "../../shared/cost";
  import type { OrderChoices } from "../../lib/db/pricing";
  import type { OrderChoice } from "../../shared/schemas";
  import { newNoteTone, type BagSubmit, type BagValues, type InitialOrder, type PickerLists } from "./types";

  interface ExtraSection {
    key: string;
    label: string;
    body: Snippet;
  }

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
    /** Optional secondary submit action for bulk entry ("Save & add another"). */
    submitAndAddAnother?: (values: BagSubmit) => Promise<string | null>;
    /** The Order field's choices; null hides it (price tracking off). */
    pricing?: OrderChoices | null;
    currency?: string;
    initialOrder?: InitialOrder;
    /** Shows the Agtron field; the stored value is kept either way. */
    agtron?: boolean;
    /** Shows the Name field; when false, bags are identified by origin, process, variety, or roaster. */
    coffeeName?: boolean;
    /** The quick weight buttons, in grams. */
    weightPresets?: number[];
    /** Rest windows are on in Settings. */
    rest?: boolean;
    cancelHref?: string;
    suppressUnload?: boolean;
    /** When set, persists unsaved form state in sessionStorage under this key. */
    draftKey?: string | null;
    /** Docks the mobile sticky action bar flush to the viewport bottom when TabBar is hidden. */
    dockBottom?: boolean;
    /** More section cards after the form's own, listed in the section navigation. */
    extraSections?: ExtraSection[];
    /** True when external content in extraSections has unsaved state (e.g. a staged photo). */
    extraDirty?: boolean;
    /** Called when the user clears a restored draft so external sections can reset too. */
    onClearDraft?: () => void;
    /** Appended to the draft-restored notice when the saved draft had external state that could not be persisted. */
    extraRestoreNote?: string;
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
    submitAndAddAnother,
    cancelHref,
    suppressUnload = false,
    draftKey = null,
    dockBottom = false,
    extraSections = [],
    extraDirty = false,
    onClearDraft,
    extraRestoreNote,
    footerRight,
    pricing = null,
    currency = DEFAULT_CURRENCY,
    initialOrder = { order_id: null, item_cents: null },
    agtron: showAgtron = false,
    coffeeName = true,
    rest: restOn = false,
    weightPresets = DEFAULT_WEIGHT_PRESETS,
  }: Props = $props();

  type FieldKey =
    | "name"
    | "identity"
    | "amount"
    | "roast_date"
    | "product_url"
    | "agtron"
    | "rest_days"
    | "order_seller"
    | "order_date"
    | "order_total"
    | "order_extra"
    | "item_price";

  const describe = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;

  const recentRoastDate = $derived(lastRoastDate && isIsoDate(lastRoastDate) && lastRoastDate < today ? lastRoastDate : null);
  const formId = $props.id();
  let values = $state<BagValues>(untrack(() => structuredClone(initial)));
  let amount = $state(untrack(() => String(initial.amount_g)));
  let busy = $state(false);
  let busyMode = $state<"primary" | "another" | null>(null);
  let allowUnload = false;
  let formError = $state("");
  let fieldErrors = $state<Partial<Record<FieldKey, string>>>({});
  let confirmDiscard = $state(false);
  let confirmClearDraft = $state(false);
  let freezeOnArrival = $state(false);
  const ROAST_DATE_WARNING = "Without a roast date, Off Roast can’t count how long this bag has rested.";
  let askRoastDate = $state(false);
  let skipRoastDate = false;
  let pendingAddAnother = false;
  let draftRestored = $state(false);
  let draftHadExtra = $state(false);
  let draftReady = $state(false);
  let draftCleared = $state(false);
  const restoreMessage = $derived(
    draftHadExtra && extraRestoreNote ? `Unfinished bag restored. ${extraRestoreNote}` : "Unfinished bag restored.",
  );

  let formEl: HTMLFormElement;
  let navListEl = $state<HTMLDivElement>();
  let nameInput = $state<HTMLInputElement>();
  let identityBox = $state<HTMLDivElement>();
  let roastDateInput = $state<HTMLInputElement>();
  let amountInput: HTMLInputElement;
  let roastLevelSelect: HTMLSelectElement;
  let urlInput: HTMLInputElement;
  let agtronInput = $state<HTMLInputElement>();
  let restInput = $state<HTMLInputElement>();
  let orderDateInput = $state<HTMLInputElement>();
  let totalInput = $state<HTMLInputElement>();
  let itemInput = $state<HTMLInputElement>();
  let sellerBox = $state<HTMLDivElement>();
  let extrasBox = $state<HTMLDivElement>();
  let primarySubmitBtn = $state<HTMLButtonElement>();
  let cancelBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let clearDraftBtn = $state<HTMLButtonElement>();
  let keepDraftBtn = $state<HTMLButtonElement>();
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
  const sym = $derived(currencySymbol(currency));
  const inputMode = $derived(moneyInputMode(currency));
  const moneyPlaceholder = $derived(inputMode === "numeric" ? "0" : "0.00");
  const initialItemPrice = untrack(() => moneyInput(initialOrder.item_cents, currency));
  let itemPrice = $state(initialItemPrice);
  const sellerOptions = $derived((pricing?.sellers ?? []).map((name) => ({ name })));
  const pickedSubscription = $derived(
    orderKey.startsWith("sub:") ? pricing?.subscriptions.find((s) => `sub:${s.id}` === orderKey) : undefined,
  );
  const creatingOrder = $derived(orderKey === "new" || orderKey.startsWith("sub:"));

  function chooseOrder(key: string) {
    orderKey = key;
    clearFieldError("order_seller", "order_date", "order_total", "order_extra", "item_price");
    const sub = pricing?.subscriptions.find((s) => `sub:${s.id}` === key);
    if (sub) {
      orderTotal = moneyInput(sub.box_cents, currency);
      orderShipping = moneyInput(sub.shipping_cents || null, currency);
      orderTax = moneyInput(sub.tax_cents || null, currency);
      orderDiscount = "";
      orderDate = today;
    } else if (key === "new") {
      orderTotal = orderShipping = orderTax = orderDiscount = "";
      orderDate = today;
    }
  }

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

  type SectionKey = string;
  interface FormSection {
    key: SectionKey;
    id: string;
    label: string;
    /** Whether the section holds a required field right now, and whether one is still empty. */
    required: boolean;
    missing: boolean;
    hasError: boolean;
  }

  const simpleRoast = $derived(!showAgtron && !restOn);

  const identified = $derived(
    hasBagIdentity({
      name: values.name,
      origin: values.origin,
      roaster: values.roaster,
      region: values.region,
      producer: values.producer,
      farm: values.farm,
      processing: values.processing,
      varietals: values.varietals,
    }),
  );

  const sections = $derived.by<FormSection[]>(() => {
    const grams = Number(amount);
    const bagMissing = (coffeeName && !values.name.trim()) || !Number.isInteger(grams) || grams <= 0;
    const orderMissing = creatingOrder && ((!pickedSubscription && !orderSeller?.trim()) || !orderTotal.trim());

    const bagSection: FormSection = {
      key: "bag",
      id: `${formId}-sec-bag`,
      label: "Bag",
      required: true,
      missing: bagMissing,
      hasError: Boolean(
        fieldErrors.name ||
          fieldErrors.roast_date ||
          fieldErrors.amount ||
          fieldErrors.product_url ||
          (askRoastDate && !values.roast_date),
      ),
    };
    const originSection: FormSection = {
      key: "origin",
      id: `${formId}-sec-origin`,
      label: coffeeName ? "Origin" : "Sourcing",
      required: false,
      missing: false,
      hasError: false,
    };
    const coffeeSection: FormSection = {
      key: "coffee",
      id: `${formId}-sec-coffee`,
      label: "Coffee",
      required: !coffeeName,
      missing: !coffeeName && !identified,
      hasError: Boolean(!coffeeName && fieldErrors.identity),
    };
    const roastSection: FormSection = {
      key: "roast",
      id: `${formId}-sec-roast`,
      label: restOn ? "Roast & rest" : "Roast",
      required: false,
      missing: false,
      hasError: Boolean(fieldErrors.agtron || fieldErrors.rest_days),
    };
    const orderSection: FormSection = {
      key: "order",
      id: `${formId}-sec-order`,
      label: "Order & price",
      required: creatingOrder,
      missing: orderMissing,
      hasError: Boolean(
        fieldErrors.order_seller ||
          fieldErrors.order_date ||
          fieldErrors.order_total ||
          fieldErrors.order_extra ||
          fieldErrors.item_price,
      ),
    };

    const list: FormSection[] = coffeeName
      ? [bagSection, originSection, coffeeSection]
      : [coffeeSection, originSection, bagSection];
    if (!simpleRoast) list.push(roastSection);
    if (pricing) list.push(orderSection);
    for (const extra of extraSections) {
      list.push({ key: extra.key, id: `${formId}-sec-${extra.key}`, label: extra.label, required: false, missing: false, hasError: false });
    }
    return list;
  });

  const sectionKeys = $derived(sections.map((s) => s.key).join(","));

  let activeSection = $state<SectionKey>(untrack(() => (coffeeName ? "bag" : "coffee")));

  let navLockUntil = 0;

  function prefersReducedMotion(): boolean {
    return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  function jumpToSection(key: SectionKey) {
    activeSection = key;
    navLockUntil = Date.now() + 900;
    const target = document.getElementById(`${formId}-sec-${key}`);
    if (!target) return;
    target.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    target.focus?.({ preventScroll: true });
  }

  $effect(() => {
    if (!formEl || typeof IntersectionObserver === "undefined") return;
    void sectionKeys;
    const nodes = [...formEl.querySelectorAll<HTMLElement>("[data-form-section]")];
    if (!nodes.length) return;
    const ratios = new Map<SectionKey, number>();
    const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    const update = () => {
      if (Date.now() < navLockUntil) return;
      const list = untrack(() => sections);
      if (atBottom()) {
        activeSection = list[list.length - 1].key;
        return;
      }
      let best: SectionKey | null = null;
      let bestRatio = 0;
      for (const s of list) {
        const ratio = ratios.get(s.key) ?? 0;
        if (ratio > bestRatio) {
          best = s.key;
          bestRatio = ratio;
        }
      }
      if (best) activeSection = best;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.formSection as SectionKey | undefined;
          if (key) ratios.set(key, entry.isIntersecting ? entry.intersectionRatio : 0);
        }
        update();
      },
      { rootMargin: "-12% 0px -65% 0px", threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const node of nodes) observer.observe(node);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("scrollend", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("scrollend", update);
    };
  });

  $effect(() => {
    void activeSection;
    void sectionKeys;
    if (!navListEl || typeof navListEl.scrollTo !== "function") return;
    const maxScroll = navListEl.scrollWidth - navListEl.clientWidth;
    if (maxScroll <= 0) return;
    const activeBtn = navListEl.querySelector<HTMLElement>('button[aria-current="location"]');
    if (!activeBtn) return;
    const listRect = navListEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const targetLeft =
      navListEl.scrollLeft + (btnRect.left - listRect.left) - (navListEl.clientWidth - btnRect.width) / 2;
    const left = Math.max(0, Math.min(maxScroll, targetLeft));
    if (Math.abs(left - navListEl.scrollLeft) < 1) return;
    navListEl.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  });

  const sectionClass =
    "grid gap-4 scroll-mt-2 rounded-md border border-line bg-surface p-5 outline-none sm:p-6 lg:scroll-mt-6";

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

  // Clear the nameless identity error as soon as any identifying field is filled.
  $effect(() => {
    if (
      !coffeeName &&
      fieldErrors.identity &&
      identified
    ) {
      untrack(() => clearFieldError("identity"));
    }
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

  function sameStringList(a: string[], b: string[]) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  const initialAmount = untrack(() => String(initial.amount_g));
  const initialRoastDate = untrack(() => initial.roast_date ?? "");
  const initialDecafMethod = untrack(() => initial.decaf_method ?? "");
  const initialLowCafReason = untrack(() => initial.low_caf_reason ?? "");
  const initialProductUrl = untrack(() => initial.product_url ?? "");
  const initialAgtron = untrack(() => (initial.agtron == null ? "" : String(initial.agtron)));
  const initialRestDays = untrack(() => (initial.rest_days == null ? "" : String(initial.rest_days)));

  const fieldsDirty = $derived(
    values.name !== initial.name ||
      values.state !== initial.state ||
      values.caffeine !== initial.caffeine ||
      decafMethod !== initialDecafMethod ||
      lowCafReason !== initialLowCafReason ||
      productUrl !== initialProductUrl ||
      values.roaster !== initial.roaster ||
      values.origin !== initial.origin ||
      values.region !== initial.region ||
      values.producer !== initial.producer ||
      values.farm !== initial.farm ||
      amount !== initialAmount ||
      (values.roast_date || "") !== initialRoastDate ||
      (!levelFromRoaster && values.roast_level !== initial.roast_level) ||
      agtron !== initialAgtron ||
      restDays !== initialRestDays ||
      !sameStringList(values.processing, initial.processing) ||
      !sameStringList(values.varietals, initial.varietals) ||
      !sameStringList(values.tasting_notes, initial.tasting_notes) ||
      (Boolean(pricing) && (creatingOrder || orderKey !== initialOrderKey || itemPrice !== initialItemPrice)) ||
      freezeOnArrival,
  );

  const dirty = $derived(fieldsDirty || extraDirty);

  const DRAFT_WRITE_DELAY_MS = 300;
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let hasPendingDraft = false;

  function writeDraft() {
    if (!draftKey) return;
    const payload = {
      values: $state.snapshot(values),
      amount,
      decafMethod,
      lowCafReason,
      productUrl,
      agtron,
      restDays,
      freezeOnArrival,
      ...(extraDirty || draftHadExtra ? { hadExtra: true } : {}),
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
  }

  function cancelPendingDraft() {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    hasPendingDraft = false;
  }

  function flushPendingDraft() {
    if (!hasPendingDraft) return;
    cancelPendingDraft();
    if (!draftReady || !draftKey || !fieldsDirty) return;
    writeDraft();
  }

  function clearStoredDraft() {
    cancelPendingDraft();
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
    itemPrice = moneyInput(initialOrder.item_cents, currency);
    lastRoaster = values.roaster;
    lastOrigin = values.origin;
    confirmDiscard = false;
    confirmClearDraft = false;
    askRoastDate = false;
    formError = "";
    fieldErrors = {};
    badExtras = [];
    draftRestored = false;
    draftHadExtra = false;
    draftCleared = true;
    clearStoredDraft();
    onClearDraft?.();
    void focusAfterTick(() => nameInput ?? firstFocusable(identityBox) ?? firstFocusable(formEl));
  }

  onMount(() => {
    window.addEventListener("pagehide", flushPendingDraft);
    let restored = false;
    if (draftKey) {
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) {
          const saved = JSON.parse(raw) as Record<string, unknown>;
          if (saved && typeof saved.values === "object" && saved.values !== null) {
            const restoredValues = { ...structuredClone(initial), ...(saved.values as Partial<BagValues>) };
            if (!coffeeName) restoredValues.name = initial.name;
            values = restoredValues;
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
            if (fieldsDirty || coffeeName) {
              draftRestored = true;
              draftHadExtra = saved.hadExtra === true;
              restored = true;
            } else {
              clearStoredDraft();
            }
          }
        }
      } catch {
        clearStoredDraft();
      }
    }
    if (!restored && adding && values.roaster && values.roast_level === null) {
      const level = findRoaster(values.roaster)?.level ?? null;
      if (level !== null) {
        values.roast_level = level;
        levelFromRoaster = true;
      }
    }
    draftReady = true;
    return () => {
      window.removeEventListener("pagehide", flushPendingDraft);
      flushPendingDraft();
    };
  });

  $effect(() => {
    if (!draftReady || !draftKey) return;
    if (!fieldsDirty) {
      clearStoredDraft();
      return;
    }
    void values.name;
    void values.state;
    void values.caffeine;
    void values.roaster;
    void values.origin;
    void values.region;
    void values.producer;
    void values.farm;
    void values.roast_date;
    void values.roast_level;
    void values.processing.length;
    for (const item of values.processing) void item;
    void values.varietals.length;
    for (const item of values.varietals) void item;
    void values.tasting_notes.length;
    for (const item of values.tasting_notes) void item;
    void amount;
    void decafMethod;
    void lowCafReason;
    void productUrl;
    void agtron;
    void restDays;
    void freezeOnArrival;
    void extraDirty;
    if (pricing) {
      void orderKey;
      void orderSeller;
      void orderDate;
      void orderTotal;
      void orderShipping;
      void orderTax;
      void orderDiscount;
      void itemPrice;
    }
    cancelPendingDraft();
    hasPendingDraft = true;
    draftTimer = setTimeout(() => {
      draftTimer = null;
      hasPendingDraft = false;
      writeDraft();
    }, DRAFT_WRITE_DELAY_MS);
  });

  $effect(() => {
    if (values.state === "empty" && freezeOnArrival) freezeOnArrival = false;
  });

  $effect(() => {
    if (extraDirty && draftHadExtra) draftHadExtra = false;
  });

  $effect(() => {
    if (!dirty) {
      confirmDiscard = false;
      confirmClearDraft = false;
      draftRestored = false;
      draftHadExtra = false;
    } else {
      draftCleared = false;
    }
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload && !suppressUnload));

  $effect(() =>
    onNavFailed(() => {
      if (busy) return;
      if (allowUnload) confirmDiscard = false;
      allowUnload = false;
    }),
  );

  function handleCancel() {
    if (busy) return;
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      void tick().then(() => keepEditingBtn?.focus());
      return;
    }
    clearStoredDraft();
    if (cancelHref) {
      allowUnload = true;
      if (!demo && route(cancelHref) !== location.pathname && history.state?.index > 0) history.back();
      else navigate(cancelHref);
    }
  }

  function dismissCancelConfirm() {
    if (busy) return;
    confirmDiscard = false;
    void tick().then(() => cancelBtn?.focus());
  }

  const boxName = (seller: string) => (/box$/i.test(seller) ? seller : `${seller} box`);

  $effect(() => {
    if (orderSeller?.trim()) untrack(() => clearFieldError("order_seller"));
  });

  function clearFieldError(...fields: FieldKey[]) {
    let changed = false;
    const next = { ...fieldErrors };
    for (const field of fields) {
      if (field in next) {
        delete next[field];
        changed = true;
      }
      if (field === "order_extra") badExtras = [];
    }
    if (changed) fieldErrors = next;
  }

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    flushPendingDraft();
    const submitter =
      event.submitter instanceof HTMLButtonElement || event.submitter instanceof HTMLInputElement
        ? event.submitter
        : null;
    // Disabling the fields while saving drops focus, so remember where it was.
    const invoker =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : submitter;
    const addAnother = Boolean(submitAndAddAnother && (submitter?.value === "another" || (skipRoastDate && pendingAddAnother)));
    const nextErrors: Partial<Record<FieldKey, string>> = {};
    let nextBadExtras: string[] = [];

    const trimmedName = values.name.trim();
    if (coffeeName) {
      if (!trimmedName) nextErrors.name = "Give the bag a name.";
      else if (trimmedName.length > 120) nextErrors.name = "Name can be at most 120 characters.";
    } else if (!identified) {
      nextErrors.identity = "Add an origin, process, variety, or roaster to identify this bag.";
    }

    const grams = Number(amount);
    if (!Number.isInteger(grams) || grams <= 0) nextErrors.amount = "Weight needs to be a whole number of grams.";
    else if (grams > 100_000) nextErrors.amount = "Weight can be at most 100,000g.";

    if (values.roast_date) {
      if (!isIsoDate(values.roast_date)) nextErrors.roast_date = "Enter a valid roast date.";
      else if (values.roast_date > today) nextErrors.roast_date = "The roast date can’t be in the future.";
    }

    const trimmedUrl = productUrl.trim();
    if (trimmedUrl) {
      if (trimmedUrl.length > 500) nextErrors.product_url = "Product URL can be at most 500 characters.";
      else if (!/^https?:\/\/.+/i.test(trimmedUrl)) nextErrors.product_url = "Product URL needs to start with http:// or https://.";
    }

    const agtronValue = wholeOrNull(agtron, 150);
    if (agtronValue === undefined) nextErrors.agtron = "Agtron needs to be a whole number from 0 to 150.";

    const restValue = wholeOrNull(restDays, 365);
    if (restValue === undefined) nextErrors.rest_days = "Rest needs to be a whole number of days, up to 365.";

    let order: OrderChoice | undefined;
    let itemCents: number | null | undefined;
    if (pricing) {
      if (orderKey === "none") order = { kind: "none" };
      else if (orderKey.startsWith("order:")) order = { kind: "existing", id: Number(orderKey.slice(6)) };
      else {
        const seller = pickedSubscription ? null : orderSeller?.trim() || null;
        if (!pickedSubscription && !seller) nextErrors.order_seller = "Name the shop or roaster you paid.";
        else if (seller && seller.length > 120) nextErrors.order_seller = "Seller can be at most 120 characters.";

        const effectiveOrderDate = orderDate || today;
        if (!isIsoDate(effectiveOrderDate) || effectiveOrderDate > today) {
          nextErrors.order_date = "Order date can’t be in the future.";
        }

        const money = validateOrderMoney(
          { total: orderTotal, shipping: orderShipping, tax: orderTax, discount: orderDiscount },
          currency,
        );
        if (money.ok) {
          if (!nextErrors.order_seller && !nextErrors.order_date) {
            order = {
              kind: "new",
              seller,
              subscription_id: pickedSubscription?.id ?? null,
              ordered_on: effectiveOrderDate,
              total_cents: money.values.total_cents,
              shipping_cents: money.values.shipping_cents,
              tax_cents: money.values.tax_cents,
              discount_cents: money.values.discount_cents,
            };
          }
        } else {
          if (money.errors.total) nextErrors.order_total = money.errors.total;
          const extraField = (["shipping", "tax", "discount"] as const).find((f) => money.errors[f]);
          if (extraField) {
            nextErrors.order_extra = money.errors[extraField];
            nextBadExtras = [extraField];
          } else if (money.errors.parts) {
            nextErrors.order_extra = money.errors.parts;
            nextBadExtras = ["shipping", "tax"];
          }
        }
      }
      if (orderKey === "none") {
        itemCents = null;
      } else {
        const item = validateMoneyField(itemPrice, {
          label: "Item price",
          currency,
          example: { decimal: "22 or 22.50", whole: "2200" },
        });
        if (!item.ok) nextErrors.item_price = item.error;
        else itemCents = item.value;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      formError = "";
      fieldErrors = nextErrors;
      badExtras = nextBadExtras;
      await tick();
      const firstKey = (
        [
          "name",
          "identity",
          "roast_date",
          "amount",
          "product_url",
          "agtron",
          "rest_days",
          "order_seller",
          "order_date",
          "order_total",
          "order_extra",
          "item_price",
        ] as FieldKey[]
      ).find((k) => k in nextErrors);
      if (firstKey === "name") nameInput?.focus();
      else if (firstKey === "identity") identityBox?.querySelector("input")?.focus();
      else if (firstKey === "roast_date") roastDateInput?.focus();
      else if (firstKey === "amount") amountInput?.focus();
      else if (firstKey === "product_url") urlInput?.focus();
      else if (firstKey === "agtron") agtronInput?.focus();
      else if (firstKey === "rest_days") restInput?.focus();
      else if (firstKey === "order_seller") sellerBox?.querySelector("input")?.focus();
      else if (firstKey === "order_date") orderDateInput?.focus();
      else if (firstKey === "order_total") totalInput?.focus();
      else if (firstKey === "order_extra") {
        const idx = ["shipping", "tax", "discount"].indexOf(nextBadExtras[0] ?? "shipping");
        extrasBox?.querySelectorAll("input")[Math.max(0, idx)]?.focus();
      } else if (firstKey === "item_price") itemInput?.focus();
      return;
    }

    const dateSkipped = skipRoastDate;
    skipRoastDate = false;
    pendingAddAnother = false;
    if (!values.roast_date && (adding || initial.roast_date) && !dateSkipped) {
      formError = "";
      fieldErrors = {};
      badExtras = [];
      pendingAddAnother = addAnother;
      askRoastDate = true;
      await tick();
      roastDateInput?.focus();
      roastDateInput?.scrollIntoView?.({ block: "center" });
      return;
    }
    busy = true;
    busyMode = addAnother ? "another" : "primary";
    allowUnload = true;
    formError = "";
    fieldErrors = {};
    badExtras = [];
    let failed = false;
    try {
      const payload: BagSubmit = {
        ...(order && { order, item_cents: itemCents }),
        ...(adding && freezeOnArrival && values.state !== "empty" && { frozen: true }),
        ...$state.snapshot(values),
        name: coffeeName ? trimmedName : initial.name,
        decaf_method: values.caffeine === "regular" ? null : decafMethod.trim() || null,
        low_caf_reason: values.caffeine === "low_caf" ? lowCafReason.trim() || null : null,
        product_url: trimmedUrl || null,
        amount_g: grams,
        roast_date: values.roast_date || null,
        agtron: agtronValue ?? null,
        rest_days: restValue ?? null,
      };
      const message = await (addAnother && submitAndAddAnother ? submitAndAddAnother(payload) : submit(payload));
      if (message) {
        failed = true;
        allowUnload = false;
        formError = message;
      } else {
        clearStoredDraft();
      }
    } catch (err) {
      failed = true;
      allowUnload = false;
      formError = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      busy = false;
      busyMode = null;
      if (failed && document.activeElement === document.body) {
        void restoreFocus(invoker, () => primarySubmitBtn ?? formEl);
      }
    }
  }

  function saveWithoutDate() {
    if (busy) return;
    skipRoastDate = true;
    askRoastDate = false;
    formEl.requestSubmit();
  }

  function cancelClear() {
    confirmClearDraft = false;
    void tick().then(() => clearDraftBtn?.focus());
  }

  function cancelClearOnEscape(e: KeyboardEvent) {
    if (e.key === "Escape") cancelClear();
  }

  function addRoastDate() {
    askRoastDate = false;
    roastDateInput?.focus();
    try {
      roastDateInput?.showPicker();
    } catch {}
  }
</script>

<form
  bind:this={formEl}
  class="lg:grid lg:grid-cols-[11rem_minmax(0,46rem)] lg:items-start lg:gap-12"
  {onsubmit}
  novalidate
  aria-busy={busy ? "true" : undefined}
>
  <nav
    aria-label="Form sections"
    data-form-section-nav
    class="sticky top-0 z-10 -mx-5 mb-5 border-b border-line bg-bg/95 px-5 py-2.5 font-ui backdrop-blur lg:top-6 lg:z-auto lg:mx-0 lg:mb-0 lg:border-b-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none"
  >
    <div
      bind:this={navListEl}
      class="flex gap-1.5 overflow-x-auto [scrollbar-width:none] max-lg:pr-8 max-lg:[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] lg:grid lg:gap-0.5 lg:overflow-visible"
    >
      {#each sections as s (s.key)}
        <button
          type="button"
          aria-current={activeSection === s.key ? "location" : undefined}
          class={`flex shrink-0 cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-ui whitespace-nowrap transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 lg:min-h-9 lg:w-full lg:border-transparent lg:px-3 lg:text-base ${activeSection === s.key ? "border-ink bg-sunken font-semibold text-ink lg:border-transparent" : "border-line bg-surface text-muted hover:border-muted hover:text-ink lg:bg-transparent lg:hover:bg-sunken"}`}
          onclick={() => jumpToSection(s.key)}
        >
          <span>{s.label}</span>
          {#if s.hasError}
            <span class="size-2 shrink-0 rounded-full bg-danger" aria-hidden="true"></span>
            <span class="sr-only">has an error</span>
          {:else if s.missing}
            <span class="text-label font-normal text-muted" aria-hidden="true">Required</span>
            <span class="sr-only">needs a required field</span>
          {:else if s.required}
            <span class="inline-flex text-muted"><Icon name="check" size={12} /></span>
            <span class="sr-only">required fields filled</span>
          {/if}
        </button>
      {/each}
    </div>
  </nav>

  <div class="grid min-w-0 gap-5">
  <LiveStatus message={draftRestored ? restoreMessage : draftCleared ? "Draft cleared." : ""} />
  {#if draftRestored}
    <div
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-sunken px-3 py-2 font-ui text-label text-muted"
    >
      {#if confirmClearDraft}
        <span>Clear restored draft?</span>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="btn btn-small btn-danger" onclick={clearDraft} onkeydown={cancelClearOnEscape}>Yes, clear</button>
          <button
            bind:this={keepDraftBtn}
            type="button"
            class="btn btn-small btn-quiet"
            onclick={cancelClear}
            onkeydown={cancelClearOnEscape}
          >
            Keep
          </button>
        </div>
      {:else}
        <span>{restoreMessage}</span>
        <button
          bind:this={clearDraftBtn}
          type="button"
          class="hit-inline inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui font-semibold text-ink underline underline-offset-2 pointer-coarse:px-1"
          onclick={() => {
            confirmClearDraft = true;
            void tick().then(() => keepDraftBtn?.focus());
          }}
        >
          Clear draft
        </button>
      {/if}
    </div>
  {/if}

  <fieldset class="m-0 grid gap-5 border-0 p-0" disabled={busy}>
    {#snippet roastDateAndWeight()}
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-3">
      <div class="grid min-w-0 content-start gap-1.5">
        <div class="stack">
          <div class="flex items-baseline justify-between gap-2">
            <label for={`${formId}-roast-date`}>Roast date</label>
            <span id={`${formId}-roast-date-rec`} class="text-label text-muted">Recommended</span>
          </div>
          <DateInput
            id={`${formId}-roast-date`}
            bind:ref={roastDateInput}
            class="field pr-2"
            max={today}
            bind:value={values.roast_date}
            aria-invalid={fieldErrors.roast_date ? "true" : undefined}
            aria-describedby={describe(
              `${formId}-roast-date-rec`,
              fieldErrors.roast_date && `${formId}-roast-date-error`,
              askRoastDate && !values.roast_date && `${formId}-roast-date-ask`,
            )}
            oninput={() => {
              askRoastDate = false;
              clearFieldError("roast_date");
            }}
          />
          {#if fieldErrors.roast_date}
            <p id={`${formId}-roast-date-error`} class="note note-error" role="alert">{fieldErrors.roast_date}</p>
          {/if}
        </div>
        {#if adding}
          <div class="flex flex-wrap items-center gap-1 font-ui" role="group" aria-label="Roast date presets">
            <button
              type="button"
              aria-pressed={values.roast_date === today}
              class={`hit-inline shrink-0 cursor-pointer whitespace-nowrap rounded border px-2.5 py-0.5 text-label transition-colors motion-reduce:transition-none pointer-coarse:px-2.5 ${values.roast_date === today ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
              onclick={() => {
                values.roast_date = today;
                askRoastDate = false;
                clearFieldError("roast_date");
              }}
            >
              Today
            </button>
            {#if recentRoastDate}
              {const recentLabel = $derived(formatShortDate(recentRoastDate, today))}
              <button
                type="button"
                aria-pressed={values.roast_date === recentRoastDate}
                aria-label={`Last bag: ${recentLabel}, most recently added roast date`}
                class={`hit-inline shrink-0 cursor-pointer whitespace-nowrap rounded border px-2.5 py-0.5 text-label transition-colors motion-reduce:transition-none pointer-coarse:px-2.5 ${values.roast_date === recentRoastDate ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
                onclick={() => {
                  values.roast_date = recentRoastDate;
                  askRoastDate = false;
                  clearFieldError("roast_date");
                }}
              >
                Last bag <span class="tabular-nums">{recentLabel}</span>
              </button>
            {/if}
            {#if values.roast_date}
              <button
                type="button"
                aria-label="Clear roast date"
                class="hit-inline shrink-0 cursor-pointer whitespace-nowrap rounded border border-transparent bg-transparent px-1.5 py-0.5 text-label text-muted transition-colors motion-reduce:transition-none hover:text-ink pointer-coarse:px-2"
                onclick={() => {
                  values.roast_date = "";
                  askRoastDate = false;
                  clearFieldError("roast_date");
                  void focusAfterTick(() => roastDateInput);
                }}
              >
                Clear
              </button>
            {/if}
          </div>
        {/if}
        <LiveStatus
          message={askRoastDate && !values.roast_date ? ROAST_DATE_WARNING : ""}
          politeness="status"
        />
        {#if askRoastDate && !values.roast_date}
          <div class="grid gap-2 rounded-md border border-line bg-sunken p-3 font-ui">
            <p id={`${formId}-roast-date-ask`} class="m-0 text-ui text-ink">{ROAST_DATE_WARNING}</p>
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
            <span id={`${formId}-amount-req`} class="text-label text-muted">Required</span>
          </div>
          <input
            id={`${formId}-amount`}
            bind:this={amountInput}
            class="field tabular-nums"
            inputmode="numeric"
            pattern="[0-9]*"
            required
            aria-required="true"
            bind:value={amount}
            aria-invalid={fieldErrors.amount ? "true" : undefined}
            aria-describedby={describe(`${formId}-amount-req`, fieldErrors.amount && `${formId}-amount-error`)}
            oninput={() => clearFieldError("amount")}
          />
          {#if fieldErrors.amount}
            <p id={`${formId}-amount-error`} class="note note-error" role="alert">{fieldErrors.amount}</p>
          {/if}
        </div>
        <div class="grid grid-cols-4 gap-1 font-ui" role="group" aria-label="Weight presets">
          {#each weightPresets as preset (preset)}
            <button
              type="button"
              aria-pressed={amount === String(preset)}
              class={`hit-inline cursor-pointer rounded border px-1 py-0.5 text-label tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:px-1.5 ${amount === String(preset) ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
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
    {/snippet}

    {#snippet stateFieldset()}
    <fieldset class="m-0 border-0 p-0">
      <legend class="stack mb-[0.35rem] p-0">State</legend>
      {#if frozen}
        <p class="muted m-0">Frozen. Thaw it to change the state.</p>
      {:else}
        <div class="flex gap-[0.4rem]">
          {#each states as s (s.value)}
            <label
              class={`tone-${s.tone} grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${values.state === s.value ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-field bg-surface text-muted hover:border-muted hover:text-ink"}`}
            >
              <input type="radio" name="state" value={s.value} bind:group={values.state} class="sr-only" />
              {s.label}
            </label>
          {/each}
        </div>
        {#if adding && values.state !== "empty"}
          <label class="mt-2 flex w-fit cursor-pointer items-center gap-2 font-ui text-ui text-ink pointer-coarse:min-h-11">
            <input type="checkbox" class="size-4 cursor-pointer" bind:checked={freezeOnArrival} />
            Freeze on arrival
          </label>
          {#if freezeOnArrival}
            <p class="muted m-0 text-label">Goes in the freezer today. Rest pauses until you thaw it.</p>
          {/if}
        {/if}
      {/if}
    </fieldset>
    {/snippet}

    {#snippet productUrlField()}
    <div class="stack">
      <label for={`${formId}-url`}>Product URL</label>
      <input
        id={`${formId}-url`}
        bind:this={urlInput}
        class="field"
        type="url"
        bind:value={productUrl}
        placeholder="e.g. https://roaster.com/products/kamwangi"
        aria-invalid={fieldErrors.product_url ? "true" : undefined}
        aria-describedby={describe(fieldErrors.product_url ? `${formId}-url-error` : `${formId}-url-hint`)}
        oninput={() => clearFieldError("product_url")}
      />
      {#if fieldErrors.product_url}
        <p id={`${formId}-url-error`} class="note note-error" role="alert">{fieldErrors.product_url}</p>
      {:else}
        <small id={`${formId}-url-hint`} class="muted">Off Roast fetches the product photo from this page unless you upload one below.</small>
      {/if}
    </div>
    {/snippet}

    {#snippet coffeeProfileFields()}
    <div class="grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
      <Picker label="Process" options={lists.processing} multiple casing="title" bind:value={values.processing} />
      <Picker label="Variety" options={lists.varietals} multiple casing="title" bind:value={values.varietals} />
    </div>
    <div class="min-w-0">
      <Picker label="Tasting notes" options={lists.tasting_notes} multiple colored toneForNew={newNoteTone} ordered casing="sentence" bind:value={values.tasting_notes} />
    </div>

    <fieldset class="m-0 border-0 p-0">
      <legend class="stack mb-[0.35rem] p-0">Caffeine</legend>
      <div class="flex gap-[0.4rem]">
        {#each caffeineLevels as c (c.value)}
          <label
            class={`grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${values.caffeine === c.value ? "border-ink bg-sunken font-semibold text-ink" : "border-field bg-surface text-muted hover:border-muted hover:text-ink"}`}
          >
            <input type="radio" name="caffeine" value={c.value} bind:group={values.caffeine} class="sr-only" />
            {c.label}
          </label>
        {/each}
      </div>
    </fieldset>

    {#if values.caffeine !== "regular"}
      <div class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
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
    {#if simpleRoast}
      {@render roastLevelField()}
    {/if}
    {/snippet}

    {#snippet roastLevelField()}
    <div class="stack content-start">
      <label for={`${formId}-roast-level`}>Roast level</label>
      <select
        id={`${formId}-roast-level`}
        bind:this={roastLevelSelect}
        class="field"
        value={values.roast_level ?? ""}
        aria-describedby={describe(((levelFromRoaster && values.roaster) || restOn) && `${formId}-roast-level-hint`)}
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
        <small id={`${formId}-roast-level-hint`} class="muted">
          {levelFromRoaster && values.roaster
            ? `Typical for ${values.roaster}.${restOn ? " Sets the rest window." : ""}`
            : "Sets the rest window."}
        </small>
      {/if}
    </div>
    {/snippet}

    {#if coffeeName}
      <section
        id={`${formId}-sec-bag`}
        tabindex="-1"
        data-form-section="bag"
        aria-labelledby={`${formId}-heading-bag`}
        class={sectionClass}
        onfocusin={() => (activeSection = "bag")}
      >
        <h2 id={`${formId}-heading-bag`} class="panel-heading">Bag</h2>
        <div class="stack">
          <div class="flex items-baseline justify-between gap-2">
            <label for={`${formId}-name`}>Name</label>
            <span id={`${formId}-name-req`} class="text-label text-muted">Required</span>
          </div>
          <input
            id={`${formId}-name`}
            bind:this={nameInput}
            class="field"
            bind:value={values.name}
            required
            aria-required="true"
            autocapitalize="words"
            placeholder="e.g. Kamwangi AA"
            aria-invalid={fieldErrors.name ? "true" : undefined}
            aria-describedby={describe(`${formId}-name-req`, fieldErrors.name && `${formId}-name-error`)}
            oninput={() => clearFieldError("name")}
          />
          {#if fieldErrors.name}
            <p id={`${formId}-name-error`} class="note note-error" role="alert">{fieldErrors.name}</p>
          {/if}
        </div>
        <div class="min-w-0">
          <Picker label="Roaster" options={lists.roasters} bind:value={values.roaster} />
        </div>
        {@render roastDateAndWeight()}
        {@render stateFieldset()}
        {@render productUrlField()}
      </section>

      <section
        id={`${formId}-sec-origin`}
        tabindex="-1"
        data-form-section="origin"
        aria-labelledby={`${formId}-heading-origin`}
        class={sectionClass}
        onfocusin={() => (activeSection = "origin")}
      >
        <h2 id={`${formId}-heading-origin`} class="panel-heading">Origin</h2>
        <div class="grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
          <Picker label="Origin" options={lists.origins} bind:value={values.origin} />
          <Picker label="Region" options={regionOptions} placeholder="e.g. Kirinyaga" bind:value={values.region} />
        </div>
        <div class="grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
          <Picker label="Producer" options={lists.producers} placeholder="e.g. New Ngariama FCS" bind:value={values.producer} />
          <Picker label="Farm or station" options={lists.farms} placeholder="e.g. Kamwangi Factory" bind:value={values.farm} />
        </div>
      </section>

      <section
        id={`${formId}-sec-coffee`}
        tabindex="-1"
        data-form-section="coffee"
        aria-labelledby={`${formId}-heading-coffee`}
        class={sectionClass}
        onfocusin={() => (activeSection = "coffee")}
      >
        <h2 id={`${formId}-heading-coffee`} class="panel-heading">Coffee</h2>
        {@render coffeeProfileFields()}
      </section>
    {:else}
      <section
        id={`${formId}-sec-coffee`}
        tabindex="-1"
        data-form-section="coffee"
        aria-labelledby={`${formId}-heading-coffee`}
        class={sectionClass}
        onfocusin={() => (activeSection = "coffee")}
      >
        <h2 id={`${formId}-heading-coffee`} class="panel-heading">Coffee</h2>
        {#if fieldErrors.identity}
          <p id={`${formId}-identity-error`} class="note note-error" role="alert">{fieldErrors.identity}</p>
        {/if}
        <div
          bind:this={identityBox}
          role="group"
          aria-label="Roaster and origin"
          aria-describedby={fieldErrors.identity ? `${formId}-identity-error` : undefined}
          class="grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
          <Picker label="Roaster" options={lists.roasters} bind:value={values.roaster} />
          <Picker label="Origin" options={lists.origins} bind:value={values.origin} />
        </div>
        {@render coffeeProfileFields()}
      </section>

      <section
        id={`${formId}-sec-origin`}
        tabindex="-1"
        data-form-section="origin"
        aria-labelledby={`${formId}-heading-origin`}
        class={sectionClass}
        onfocusin={() => (activeSection = "origin")}
      >
        <h2 id={`${formId}-heading-origin`} class="panel-heading">Sourcing</h2>
        <div class="grid grid-cols-1 gap-4 *:min-w-0 sm:grid-cols-2 sm:gap-3">
          <Picker label="Region" options={regionOptions} placeholder="e.g. Kirinyaga" bind:value={values.region} />
          <Picker label="Producer" options={lists.producers} placeholder="e.g. New Ngariama FCS" bind:value={values.producer} />
          <Picker label="Farm or station" options={lists.farms} placeholder="e.g. Kamwangi Factory" bind:value={values.farm} />
        </div>
      </section>

      <section
        id={`${formId}-sec-bag`}
        tabindex="-1"
        data-form-section="bag"
        aria-labelledby={`${formId}-heading-bag`}
        class={sectionClass}
        onfocusin={() => (activeSection = "bag")}
      >
        <h2 id={`${formId}-heading-bag`} class="panel-heading">Bag</h2>
        {@render roastDateAndWeight()}
        {@render stateFieldset()}
        {@render productUrlField()}
      </section>
    {/if}

    {#if !simpleRoast}
    <section
      id={`${formId}-sec-roast`}
      tabindex="-1"
      data-form-section="roast"
      aria-labelledby={`${formId}-heading-roast`}
      class={sectionClass}
      onfocusin={() => (activeSection = "roast")}
    >
      <h2 id={`${formId}-heading-roast`} class="panel-heading">{restOn ? "Roast & rest" : "Roast"}</h2>
    <div class="grid grid-cols-1 gap-3 *:min-w-0 sm:grid-cols-2">
    {@render roastLevelField()}
        {#if showAgtron}<div class="stack content-start">
          <label for={`${formId}-agtron`}>Agtron (ground)</label>
          <input
            id={`${formId}-agtron`}
            bind:this={agtronInput}
            class="field tabular-nums placeholder:normal-nums"
            inputmode="numeric"
            pattern="[0-9]*"
            bind:value={agtron}
            placeholder="e.g. 100"
            aria-invalid={fieldErrors.agtron ? "true" : undefined}
            aria-describedby={describe(fieldErrors.agtron ? `${formId}-agtron-error` : `${formId}-agtron-hint`)}
            oninput={() => clearFieldError("agtron")}
          />
          {#if fieldErrors.agtron}
            <p id={`${formId}-agtron-error`} class="note note-error" role="alert">{fieldErrors.agtron}</p>
          {:else if agtronLevel && agtronLevel !== values.roast_level}
            <small id={`${formId}-agtron-hint`} class="muted flex flex-wrap items-center gap-x-1.5">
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
            <small id={`${formId}-agtron-hint`} class="muted">Ground Agtron (25–135, higher is lighter){restOn ? " nudges the window" : ""}.</small>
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
            aria-invalid={fieldErrors.rest_days ? "true" : undefined}
            aria-describedby={describe(fieldErrors.rest_days ? `${formId}-rest-error` : `${formId}-rest-hint`)}
            oninput={() => clearFieldError("rest_days")}
          />
          {#if fieldErrors.rest_days}
            <p id={`${formId}-rest-error`} class="note note-error" role="alert">{fieldErrors.rest_days}</p>
          {:else if restDays.trim() && !values.roast_level}
            <small id={`${formId}-rest-hint`} class="flex flex-wrap items-center gap-x-1.5 text-ink">
              <span>Choose a roast level above to show a rest window for this bag.</span>
              <button
                type="button"
                class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui font-semibold text-accent underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-1"
                onclick={() => roastLevelSelect?.focus()}
              >
                Set level
              </button>
            </small>
          {:else}
            <small id={`${formId}-rest-hint`} class="muted">
              {roasterRest != null
                ? `${values.roaster} suggests ${roasterRest} days. Fill in only if this bag says otherwise.`
                : "Only if the bag says something different."}
            </small>
          {/if}
        </div>{/if}
    </div>
    </section>
    {/if}

    {#if pricing}
      <section
        id={`${formId}-sec-order`}
        tabindex="-1"
        data-form-section="order"
        aria-labelledby={`${formId}-heading-order`}
        class={sectionClass}
        onfocusin={() => (activeSection = "order")}
      >
        <h2 id={`${formId}-heading-order`} class="panel-heading">Order & price</h2>
      <div class="stack">
        <label for={`${formId}-order`}>Order</label>
        <select
          id={`${formId}-order`}
          class="field"
          value={orderKey}
          aria-describedby={`${formId}-order-hint`}
          onchange={(e) => chooseOrder(e.currentTarget.value)}
        >
          <option value="none">None (no price)</option>
          {#if pricing.orders.length > 0}
            <optgroup label="Open boxes and recent orders">
              {#each pricing.orders as o (o.id)}<option value={`order:${o.id}`}>{o.label}: {o.summary}</option>{/each}
            </optgroup>
          {/if}
          {#if pricing.subscriptions.length > 0}
            <optgroup label="New box from a subscription">
              {#each pricing.subscriptions as s (s.id)}<option value={`sub:${s.id}`}>
                  {boxName(s.name ? `${s.seller} ${s.name}` : s.seller)} ({s.bags_per_box} bags, {formatMoney(s.box_cents, { whole: true, currency })})
                </option>{/each}
            </optgroup>
          {/if}
          <option value="new">New order…</option>
        </select>
        <small id={`${formId}-order-hint`} class="muted">
          {orderKey === "none"
            ? "A bag’s cost is its share of what the order charged."
            : pickedSubscription
              ? "Starts this month’s box. Change the total if this month’s charge was different."
              : orderKey === "new"
                ? "One bag or several: save & add another to keep adding to this order."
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
                required
                invalid={Boolean(fieldErrors.order_seller)}
                describedBy={fieldErrors.order_seller ? `${formId}-order-seller-error` : undefined}
                bind:value={orderSeller}
              />
              {#if fieldErrors.order_seller}
                <p id={`${formId}-order-seller-error`} class="note note-error" role="alert">{fieldErrors.order_seller}</p>
              {/if}
            </div>
          {/if}
          <div class="stack content-start">
            <label for={`${formId}-order-date`}>{pickedSubscription ? "Box date" : "Order date"}</label>
            <DateInput
              id={`${formId}-order-date`}
              bind:ref={orderDateInput}
              class="field pr-2"
              max={today}
              bind:value={orderDate}
              aria-invalid={fieldErrors.order_date ? "true" : undefined}
              aria-describedby={fieldErrors.order_date ? `${formId}-order-date-error` : undefined}
              oninput={() => clearFieldError("order_date")}
            />
            {#if fieldErrors.order_date}
              <p id={`${formId}-order-date-error`} class="note note-error" role="alert">{fieldErrors.order_date}</p>
            {/if}
          </div>
          <div class="stack content-start">
            <div class="flex items-baseline justify-between gap-2">
              <label for={`${formId}-order-total`}>Total charged ({sym})</label>
              <span id={`${formId}-order-total-req`} class="text-label text-muted">Required</span>
            </div>
            <input
              id={`${formId}-order-total`}
              bind:this={totalInput}
              class="field tabular-nums placeholder:normal-nums"
              inputmode={inputMode}
              required
              aria-required="true"
              placeholder={moneyPlaceholder}
              bind:value={orderTotal}
              aria-invalid={fieldErrors.order_total ? "true" : undefined}
              aria-describedby={describe(
                `${formId}-order-total-req`,
                fieldErrors.order_total ? `${formId}-order-total-error` : `${formId}-order-total-hint`,
              )}
              oninput={() => clearFieldError("order_total")}
            />
            {#if fieldErrors.order_total}
              <p id={`${formId}-order-total-error`} class="note note-error" role="alert">{fieldErrors.order_total}</p>
            {:else}
              <small id={`${formId}-order-total-hint`} class="muted">Everything your card was charged.</small>
            {/if}
          </div>
          <div class="col-span-full grid grid-cols-1 gap-2 sm:grid-cols-3" bind:this={extrasBox}>
            {#each [[`Shipping (${sym})`, "shipping"], [`Tax (${sym})`, "tax"], [`Discount (${sym})`, "discount"]] as const as [label, key] (key)}
              <label class="stack content-end">
                {label}
                {#if key === "shipping"}<input class="field tabular-nums placeholder:normal-nums" inputmode={inputMode} bind:value={orderShipping} placeholder={moneyPlaceholder} aria-invalid={fieldErrors.order_extra && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldErrors.order_extra && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />
                {:else if key === "tax"}<input class="field tabular-nums placeholder:normal-nums" inputmode={inputMode} bind:value={orderTax} placeholder={moneyPlaceholder} aria-invalid={fieldErrors.order_extra && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldErrors.order_extra && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />
                {:else}<input class="field tabular-nums placeholder:normal-nums" inputmode={inputMode} bind:value={orderDiscount} placeholder={moneyPlaceholder} aria-invalid={fieldErrors.order_extra && badExtras.includes(key) ? "true" : undefined} aria-describedby={fieldErrors.order_extra && badExtras.includes(key) ? `${formId}-order-extra-error` : undefined} oninput={() => clearFieldError("order_extra")} />{/if}
              </label>
            {/each}
            {#if fieldErrors.order_extra}
              <p id={`${formId}-order-extra-error`} class="note note-error col-span-full" role="alert">{fieldErrors.order_extra}</p>
            {/if}
          </div>
        </div>
      {/if}

      {#if orderKey !== "none"}
        <div class="stack max-w-[16rem]">
          <label for={`${formId}-item-price`}>Item price ({sym})</label>
          <input
            id={`${formId}-item-price`}
            bind:this={itemInput}
            class="field tabular-nums placeholder:normal-nums"
            inputmode={inputMode}
            bind:value={itemPrice}
            placeholder={moneyPlaceholder}
            aria-invalid={fieldErrors.item_price ? "true" : undefined}
            aria-describedby={describe(fieldErrors.item_price ? `${formId}-item-price-error` : `${formId}-item-price-hint`)}
            oninput={() => clearFieldError("item_price")}
          />
          {#if fieldErrors.item_price}
            <p id={`${formId}-item-price-error`} class="note note-error" role="alert">{fieldErrors.item_price}</p>
          {:else}
            <small id={`${formId}-item-price-hint`} class="muted">This bag’s line on the receipt. When every bag has one, the total splits by these.</small>
          {/if}
        </div>
      {/if}
      </section>
    {/if}

    {#each extraSections as extra (extra.key)}
      <section
        id={`${formId}-sec-${extra.key}`}
        tabindex="-1"
        data-form-section={extra.key}
        aria-labelledby={`${formId}-heading-${extra.key}`}
        class={sectionClass}
        onfocusin={() => (activeSection = extra.key)}
      >
        <h2 id={`${formId}-heading-${extra.key}`} class="panel-heading">{extra.label}</h2>
        {@render extra.body()}
      </section>
    {/each}
  </fieldset>

  <div
    data-form-actions
    class={`sticky bottom-0 z-10 grid min-w-0 gap-[0.6rem] border-t border-line bg-bg/95 py-3 backdrop-blur max-md:-mx-5 max-md:bg-surface/95 max-md:px-5 ${dockBottom ? "max-md:bottom-0 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]" : "max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))]"}`}
  >
    <LiveStatus
      id={`${formId}-error`}
      message={formError}
      politeness="alert"
      visibility="visible"
      class="note note-error block empty:hidden"
    />
    <div class="flex flex-wrap items-center justify-between gap-3">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class={`flex flex-wrap items-center gap-2 max-sm:w-full ${confirmDiscard && cancelHref ? "max-sm:flex-col max-sm:items-stretch" : "max-sm:gap-1.5"}`}
        onkeydown={(e) => {
          if (e.key === "Escape" && confirmDiscard) dismissCancelConfirm();
        }}
      >
        {#if confirmDiscard && cancelHref}
          <span class="font-ui text-ui text-muted">Discard unsaved changes?</span>
          <div class="flex flex-nowrap items-center gap-2">
            <button class="btn btn-danger max-sm:flex-1 max-sm:px-3" type="button" aria-disabled={busy || undefined} onclick={handleCancel}>Discard</button>
            <button bind:this={keepEditingBtn} class="btn btn-quiet max-sm:flex-1 max-sm:px-3" type="button" aria-disabled={busy || undefined} onclick={dismissCancelConfirm}>Keep editing</button>
          </div>
        {:else}
          <button bind:this={primarySubmitBtn} class="btn max-sm:flex-1 max-sm:px-3" type="submit" name="intent" value="primary" aria-disabled={busy || undefined}>
            {busyMode === "primary" ? "Saving…" : submitLabel}
          </button>
          {#if submitAndAddAnother}
            <button class="btn btn-quiet max-sm:px-3" type="submit" name="intent" value="another" aria-label="Save & add another" aria-disabled={busy || undefined}>
              {#if busyMode === "another"}Saving…{:else}<span class="max-sm:hidden">Save & add another</span><span class="sm:hidden">Add another</span>{/if}
            </button>
          {/if}
          {#if cancelHref}
            <button bind:this={cancelBtn} class={`btn btn-quiet max-sm:px-3 ${submitAndAddAnother ? "" : "max-sm:flex-1"}`} type="button" aria-disabled={busy || undefined} onclick={handleCancel}>Cancel</button>
          {/if}
        {/if}
      </div>
    </div>
  </div>
  {#if footerRight}
    <div data-form-footer class={dockBottom ? "max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))]" : undefined}>
      {@render footerRight()}
    </div>
  {/if}
  </div>
</form>
