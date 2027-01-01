<script lang="ts">
  import { actions, demo, navigate } from "../../lib/client";
  import { queueToast, showToast } from "../../lib/toast";
  import { onDestroy, tick, untrack } from "svelte";
  import { bagFullTitle } from "../../shared/bag-title";
  import { DEFAULT_CURRENCY, formatMoney } from "../../shared/cost";
  import { localToday } from "../../shared/dates";
  import { deviceToday } from "../../lib/device-today.svelte";
  import { uploadBagPhoto } from "../../lib/upload-photo";
  import type { OrderChoices } from "../../lib/db/pricing";
  import BagForm from "./BagForm.svelte";
  import StagedBagPhoto from "./StagedBagPhoto.svelte";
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
  let stagedFile = $state<File | null>(null);
  let stagedPreviewUrl = $state<string | null>(null);

  function clearStagedPhoto() {
    if (stagedPreviewUrl) {
      URL.revokeObjectURL(stagedPreviewUrl);
      stagedPreviewUrl = null;
    }
    stagedFile = null;
  }

  function selectStagedPhoto(file: File) {
    if (stagedPreviewUrl) URL.revokeObjectURL(stagedPreviewUrl);
    stagedFile = file;
    stagedPreviewUrl = URL.createObjectURL(file);
  }

  onDestroy(clearStagedPhoto);

  const draftKey = $derived(
    currentOrder
      ? `${demo ? "demo" : "offroast"}:add-draft:order-${currentOrder}`
      : `${demo ? "demo" : "offroast"}:add-draft`,
  );

  async function submit(values: BagSubmit) {
    const fileToUpload = stagedFile;
    const { data, error } = await actions.bags.create({
      ...values,
      today: localToday(),
      ...(fileToUpload ? { skip_image_scrape: true } : {}),
    });
    if (error) return error.message;
    let uploadError: string | null = null;
    if (fileToUpload) {
      const uploaded = await uploadBagPhoto(data.id, fileToUpload);
      if (!uploaded.ok) uploadError = uploaded.error;
      clearStagedPhoto();
    }
    const again = new URLSearchParams();
    if (data.order_id) again.set("order", String(data.order_id));
    if (data.order_id && data.roaster) again.set("roaster", data.roaster.name);
    const title = bagFullTitle(data, coffeeName);
    if (uploadError) {
      queueToast({
        message: `Added ${title}, but the photo couldn’t be uploaded.`,
        description: `${uploadError} You can upload it from this page.`,
        error: true,
      });
    } else {
      queueToast({
        message: `Added ${title}.`,
        link: data.order_id
          ? { label: "Add another from this order", href: `/add?${again}` }
          : { label: "Add another", href: "/add" },
      });
    }
    navigate(`/bags/${data.id}`);
    return null;
  }

  async function submitAndAddAnother(values: BagSubmit) {
    const today = localToday();
    const fileToUpload = stagedFile;
    const { data, error } = await actions.bags.create({
      ...values,
      today,
      ...(fileToUpload ? { skip_image_scrape: true } : {}),
    });
    if (error) return error.message;
    let uploadError: string | null = null;
    const [optionsResult, pricingResult, uploadResult] = await Promise.all([
      Promise.resolve()
        .then(() => actions.options.list())
        .catch(() => null),
      currentPricing
        ? Promise.resolve()
            .then(() => actions.pricing.orderChoices({ today, current: data.order_id }))
            .catch(() => null)
        : Promise.resolve(null),
      fileToUpload ? uploadBagPhoto(data.id, fileToUpload) : Promise.resolve(null),
    ]);
    if (uploadResult && !uploadResult.ok) uploadError = uploadResult.error;
    clearStagedPhoto();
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
    const title = bagFullTitle(data, coffeeName);
    if (uploadError) {
      showToast(`Added ${title}, but the photo couldn’t be uploaded.`, {
        description: uploadError,
        error: true,
        link: { label: "Open bag", href: `/bags/${data.id}` },
      });
    } else {
      showToast(`Added ${title}. Ready for the next one.`);
    }
    formVersion += 1;
    await tick();
    window.scrollTo?.({ top: 0 });
    containerEl?.querySelector<HTMLInputElement>("input")?.focus();
    return null;
  }
</script>

{#snippet photo()}
  <StagedBagPhoto previewUrl={stagedPreviewUrl} onSelect={selectStagedPhoto} onRemove={clearStagedPhoto} />
{/snippet}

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
      extraSections={[{ key: "photo", label: "Photo", body: photo }]}
      extraDirty={Boolean(stagedFile)}
      onClearDraft={clearStagedPhoto}
      extraRestoreNote="Select your photo again."
      submitLabel="Add bag"
      adding
      cancelHref="/"
      {submit}
      {submitAndAddAnother}
    />
  {/key}
</div>
