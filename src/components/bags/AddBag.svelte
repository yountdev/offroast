<script lang="ts">
  import { actions, demo, navigate } from "../../lib/client";
  import { queueToast, showToast } from "../../lib/toast";
  import { tick, untrack } from "svelte";
  import { bagFullTitle } from "../../shared/bag-title";
  import { DEFAULT_CURRENCY, formatMoney } from "../../shared/cost";
  import { localToday } from "../../shared/dates";
  import { deviceToday } from "../../lib/device-today.svelte";
  import type { OrderChoices } from "../../lib/db/pricing";
  import BagForm from "./BagForm.svelte";
  import { NEW_BAG, pickerLists, type BagSubmit, type PickerLists } from "./types";

  let {
    lists,
    today: serverToday,
    lastRoastDate = null,
    pricing = null,
    currency = DEFAULT_CURRENCY,
    fromOrder = null,
    roaster = null,
    agtron = false,
    weightPresets,
    coffeeName = true,
    rest = false,
  }: {
    lists: PickerLists;
    today: string;
    lastRoastDate?: string | null;
    pricing?: OrderChoices | null;
    currency?: string;
    fromOrder?: number | null;
    roaster?: string | null;
    agtron?: boolean;
    weightPresets?: number[];
    coffeeName?: boolean;
    rest?: boolean;
  } = $props();
  const day = deviceToday(untrack(() => serverToday));

  let formVersion = $state(0);
  let currentLists = $state<PickerLists>(untrack(() => $state.snapshot(lists)));
  let currentOrder = $state<number | null>(untrack(() => fromOrder));
  let currentRoaster = $state<string | null>(untrack(() => roaster));
  let currentLastRoastDate = $state<string | null>(untrack(() => lastRoastDate));
  let currentPricing = $state<OrderChoices | null>(untrack(() => (pricing ? $state.snapshot(pricing) : null)));
  let currentWeightPresets = $state(untrack(() => weightPresets));
  let containerEl = $state<HTMLDivElement>();

  const draftKey = $derived(
    currentOrder
      ? `${demo ? "demo" : "offroast"}:add-draft:order-${currentOrder}`
      : `${demo ? "demo" : "offroast"}:add-draft`,
  );

  async function submit(values: BagSubmit) {
    const { data, error } = await actions.bags.create({ ...values, today: localToday() });
    if (error) return error.message;
    const again = new URLSearchParams();
    if (data.order_id) again.set("order", String(data.order_id));
    if (data.order_id && data.roaster) again.set("roaster", data.roaster.name);
    queueToast({
      message: `Added ${bagFullTitle(data, coffeeName)}.`,
      link: data.order_id
        ? { label: "Add another from this order", href: `/add?${again}` }
        : { label: "Add another", href: "/add" },
    });
    navigate(`/bags/${data.id}`);
    return null;
  }

  async function submitAndAddAnother(values: BagSubmit) {
    const today = localToday();
    const { data, error } = await actions.bags.create({ ...values, today });
    if (error) return error.message;
    const [optionsResult, pricingResult] = await Promise.all([
      Promise.resolve()
        .then(() => actions.options.list())
        .catch(() => null),
      currentPricing
        ? Promise.resolve()
            .then(() => actions.pricing.orderChoices({ today, current: data.order_id }))
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    // Clear the saved draft here: changing currentOrder below switches draftKey and remounts
    // BagForm, so BagForm's own clear after success would miss this key.
    try {
      sessionStorage.removeItem(draftKey);
    } catch {}
    if (data.roast_date) currentLastRoastDate = data.roast_date;
    currentOrder = data.order_id ?? null;
    currentRoaster = data.roaster?.name ?? null;
    if (optionsResult && !optionsResult.error && optionsResult.data) {
      currentLists = pickerLists(optionsResult.data);
      currentWeightPresets = optionsResult.data.weight_presets;
    }
    if (pricingResult && !pricingResult.error && pricingResult.data) {
      currentPricing = pricingResult.data;
    }
    if (currentPricing && data.order_id && !currentPricing.orders.some((o) => o.id === data.order_id)) {
      const pickedSub =
        values.order?.kind === "new" && values.order.subscription_id
          ? currentPricing.subscriptions.find((s) => s.id === (values.order?.kind === "new" ? values.order.subscription_id : null))
          : undefined;
      const sellerLabel =
        values.order?.kind === "new"
          ? (values.order.seller ?? (pickedSub ? `${[pickedSub.seller, pickedSub.name].filter(Boolean).join(" ")} box` : "New order"))
          : "Order";
      const totalSummary =
        values.order?.kind === "new" ? `${formatMoney(values.order.total_cents, { currency })}, 1 bag` : "1 bag";
      currentPricing = {
        ...currentPricing,
        orders: [{ id: data.order_id, label: sellerLabel, summary: totalSummary, open: true }, ...currentPricing.orders],
        subscriptions:
          pickedSub
            ? currentPricing.subscriptions.filter((s) => s.id !== pickedSub.id)
            : currentPricing.subscriptions,
      };
    }
    showToast(`Added ${bagFullTitle(data, coffeeName)}. Ready for the next one.`);
    formVersion += 1;
    await tick();
    window.scrollTo?.({ top: 0 });
    containerEl?.querySelector<HTMLInputElement>("input")?.focus();
    return null;
  }
</script>

<div bind:this={containerEl}>
  {#key formVersion}
    <BagForm
      initial={{ ...NEW_BAG, roaster: currentRoaster }}
      initialOrder={{ order_id: currentOrder, item_cents: null }}
      pricing={currentPricing}
      {currency}
      {agtron}
      weightPresets={currentWeightPresets}
      {coffeeName}
      {rest}
      lists={currentLists}
      today={day.value}
      lastRoastDate={currentLastRoastDate}
      {draftKey}
      dockBottom
      submitLabel="Add bag"
      adding
      cancelHref="/"
      {submit}
      {submitAndAddAnother}
    />
  {/key}
</div>
