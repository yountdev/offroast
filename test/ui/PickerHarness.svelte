<script lang="ts">
  import { untrack } from "svelte";
  import Picker from "../../src/components/bags/Picker.svelte";
  import type { PickerOption } from "../../src/components/bags/types";
  import type { TagCasing } from "../../src/shared/casing";

  let { options, multiple = false, ordered = false, casing, toneForNew, openOnFocus = true, value: start }: { options: PickerOption[]; multiple?: boolean; ordered?: boolean; casing?: TagCasing; toneForNew?: (name: string) => string | null; openOnFocus?: boolean; value: string | null | string[] } = $props();
  let value = $state(untrack(() => start));
</script>

<Picker label="Test" {options} {multiple} {ordered} {casing} {toneForNew} {openOnFocus} colored bind:value />
<output data-testid="value">{JSON.stringify(value)}</output>
