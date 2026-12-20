<script lang="ts">
  import Icon from "../Icon.svelte";
  import { bagTitle } from "../../shared/bag-title";
  import type { Bag } from "../../lib/db/bags";

  let { bag, compact = false, coffeeName = true }: { bag: Bag; compact?: boolean; coffeeName?: boolean } = $props();
  const title = $derived(bagTitle(bag, coffeeName));
</script>

<button
  type="button"
  class={compact
    ? "inline-flex size-7 items-center justify-center rounded border border-transparent bg-surface text-muted transition-colors duration-150 motion-reduce:transition-none hover:border-line hover:bg-sunken hover:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    : "btn btn-small btn-quiet px-2 pointer-coarse:min-w-11 max-lg:border-transparent max-lg:bg-sunken max-lg:hover:bg-line"}
  popovertarget={`bag-menu-${bag.id}`}
  aria-haspopup="menu"
  aria-expanded="false"
  aria-label={`Actions for ${title}`}
  data-bag-menu-button
>
  <Icon name="dots-three" size={20} />
</button>
