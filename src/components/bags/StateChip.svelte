<script lang="ts">
  import { STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import type { BagState } from "../../shared/rest";

  interface Props {
    state: BagState;
  }

  let { state }: Props = $props();
</script>

<span class={`chip tone-${STATE_TONE[state]}`}>
  {STATE_LABEL[state]}
</span>
