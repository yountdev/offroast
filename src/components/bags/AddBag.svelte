<script lang="ts">
  import { actions, navigate } from "../../lib/client";
  import { queueToast } from "../../lib/toast";
  import { localToday } from "../../shared/dates";
  import BagForm from "./BagForm.svelte";
  import { NEW_BAG, type PickerLists } from "./types";

  let { lists, today }: { lists: PickerLists; today: string } = $props();

  async function submit(values: typeof NEW_BAG) {
    const { data, error } = await actions.bags.create({ ...values, today: localToday() });
    if (error) return error.message;
    queueToast({
      message: `Added ${values.name.trim() || "bag"}.`,
      link: { label: "Add another", href: "/add" },
    });
    navigate(`/bags/${data.id}`);
    return null;
  }
</script>

<BagForm initial={NEW_BAG} {lists} {today} submitLabel="Add bag" cancelHref="/" {submit} />
