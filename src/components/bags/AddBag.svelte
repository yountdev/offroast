<script lang="ts">
  import { actions, demo, navigate } from "../../lib/client";
  import { queueToast } from "../../lib/toast";
  import { untrack } from "svelte";
  import { localToday } from "../../shared/dates";
  import { deviceToday } from "../../lib/device-today.svelte";
  import type { OrderChoices } from "../../lib/db/pricing";
  import BagForm from "./BagForm.svelte";
  import { NEW_BAG, type BagSubmit, type PickerLists } from "./types";

  let {
    lists,
    today: serverToday,
    lastRoastDate = null,
    pricing = null,
    fromOrder = null,
    roaster = null,
    agtron = false,
    rest = false,
  }: {
    lists: PickerLists;
    today: string;
    lastRoastDate?: string | null;
    pricing?: OrderChoices | null;
    fromOrder?: number | null;
    roaster?: string | null;
    agtron?: boolean;
    rest?: boolean;
  } = $props();
  const day = deviceToday(untrack(() => serverToday));
  const draftKey = $derived(
    fromOrder
      ? `${demo ? "demo" : "offroast"}:add-draft:order-${fromOrder}`
      : `${demo ? "demo" : "offroast"}:add-draft`,
  );

  async function submit(values: BagSubmit) {
    const { data, error } = await actions.bags.create({ ...values, today: localToday() });
    if (error) return error.message;
    const again = new URLSearchParams();
    if (data.order_id) again.set("order", String(data.order_id));
    if (data.order_id && data.roaster) again.set("roaster", data.roaster.name);
    queueToast({
      message: `Added ${values.name.trim() || "bag"}.`,
      link: data.order_id
        ? { label: "Add another from this order", href: `/add?${again}` }
        : { label: "Add another", href: "/add" },
    });
    navigate(`/bags/${data.id}`);
    return null;
  }
</script>

<BagForm
  initial={{ ...NEW_BAG, roaster }}
  initialOrder={{ order_id: fromOrder, item_cents: null }}
  {pricing}
  {agtron}
  {rest}
  {lists}
  today={day.value}
  {lastRoastDate}
  {draftKey}
  submitLabel="Add bag"
  adding
  cancelHref="/"
  {submit}
/>
