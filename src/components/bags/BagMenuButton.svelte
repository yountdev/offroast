<script lang="ts">
  import Icon from "../Icon.svelte";
  import type { Bag } from "../../lib/db/bags";

  let { bag, compact = false }: { bag: Bag; compact?: boolean } = $props();
</script>

<button
  type="button"
  class={compact
    ? "inline-flex size-7 items-center justify-center rounded border border-transparent bg-surface text-muted transition-colors duration-150 motion-reduce:transition-none hover:border-line hover:bg-sunken hover:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    : "btn btn-small btn-quiet px-2 pointer-coarse:min-w-11 max-lg:border-transparent max-lg:bg-transparent max-lg:hover:bg-sunken pointer-coarse:border-line"}
  popovertarget={`bag-menu-${bag.id}`}
  aria-haspopup="menu"
  aria-expanded="false"
  aria-label={`Actions for ${bag.name}`}
  data-bag-menu-button
>
  <Icon name="dots-three" size={20} />
</button>
