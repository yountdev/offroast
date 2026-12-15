<script lang="ts">
  import { actions, navigate } from "../../lib/client";
  import { queueToast } from "../../lib/toast";
  import { localToday } from "../../shared/dates";
  import type { OrderChoices } from "../../lib/db/pricing";
  import BagForm from "./BagForm.svelte";
  import { NEW_BAG, type BagSubmit, type PickerLists } from "./types";

  let {
    lists,
    today,
    pricing = null,
    fromOrder = null,
    roaster = null,
    agtron = false,
    roastLevel = true,
  }: {
    lists: PickerLists;
    today: string;
    pricing?: OrderChoices | null;
    fromOrder?: number | null;
    roaster?: string | null;
    agtron?: boolean;
    roastLevel?: boolean;
  } = $props();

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
  {roastLevel}
  {lists}
  {today}
  submitLabel="Add bag"
  adding
  cancelHref="/"
  {submit}
/>
