<script lang="ts">
  import { untrack } from "svelte";
  import Picker from "../../src/components/bags/Picker.svelte";
  import type { PickerOption } from "../../src/components/bags/types";

  let { options, multiple = false, ordered = false, toneForNew, value: start }: { options: PickerOption[]; multiple?: boolean; ordered?: boolean; toneForNew?: (name: string) => string | null; value: string | null | string[] } = $props();
  let value = $state(untrack(() => start));
</script>

<Picker label="Test" {options} {multiple} {ordered} {toneForNew} colored bind:value />
<output data-testid="value">{JSON.stringify(value)}</output>
