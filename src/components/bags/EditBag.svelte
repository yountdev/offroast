<script lang="ts">
  import { actions, demo, navigate, route } from "../../lib/client";
  import { untrack } from "svelte";
  import { deviceToday } from "../../lib/device-today.svelte";
  import type { Bag } from "../../lib/db/bags";
  import type { OrderChoices } from "../../lib/db/pricing";
  import { queueToast } from "../../lib/toast";
  import { bagFullTitle } from "../../shared/bag-title";
  import { DEFAULT_CURRENCY } from "../../shared/cost";
  import BagForm from "./BagForm.svelte";
  import BagPhoto from "./BagPhoto.svelte";
  import DeleteBag from "./DeleteBag.svelte";
  import { bagValues, type BagSubmit, type PickerLists } from "./types";

  let {
    bag,
    lists,
    today: serverToday,
    imgSrc = null,
    pricing = null,
    currency = DEFAULT_CURRENCY,
    agtron = false,
    weightPresets,
    coffeeName = true,
    rest = false,
  }: {
    bag: Bag;
    lists: PickerLists;
    today: string;
    imgSrc?: string | null;
    pricing?: OrderChoices | null;
    currency?: string;
    agtron?: boolean;
    weightPresets?: number[];
    coffeeName?: boolean;
    rest?: boolean;
  } = $props();
  const day = deviceToday(untrack(() => serverToday));

  let suppressUnload = $state(false);
  const frozen = $derived(bag.state === "frozen");
  const title = $derived(bagFullTitle(bag, coffeeName));

  async function save(values: BagSubmit) {
    const { state, ...fields } = values;
    const { error } = await actions.bags.update({ id: bag.id, ...fields, ...(frozen ? {} : { state }), today: day.value });
    if (error) return error.message;
    queueToast({ message: "Saved." });
    // Leave the edit page out of history so Back skips it.
    const bagPath = `/bags/${bag.id}`;
    if (!demo && route(bagPath) !== location.pathname && history.state?.index > 0) history.back();
    else navigate(bagPath, { history: "replace" });
    return null;
  }
</script>

<div class="page-head">
  <div class="grid min-w-0 gap-1">
    <h1 class="page-title">Edit bag</h1>
    <p class="m-0 font-ui text-base text-muted">{title}</p>
  </div>
</div>

{#snippet photo()}<BagPhoto {bag} {imgSrc} alt={title} />{/snippet}
{#snippet remove()}<DeleteBag id={bag.id} {title} onDeleted={() => (suppressUnload = true)} />{/snippet}

<BagForm
  initial={bagValues(bag)}
  initialOrder={{ order_id: bag.order_id, item_cents: bag.item_cents }}
  {pricing}
  {currency}
  {agtron}
  {weightPresets}
  {coffeeName}
  {rest}
  {lists}
  today={day.value}
  {frozen}
  {suppressUnload}
  draftKey={`${demo ? "demo" : "offroast"}:edit-draft:${bag.id}`}
  dockBottom
  extraSections={[{ key: "photo", label: "Photo", body: photo }]}
  submitLabel="Save changes"
  submit={save}
  cancelHref={`/bags/${bag.id}`}
  footerRight={remove}
/>
