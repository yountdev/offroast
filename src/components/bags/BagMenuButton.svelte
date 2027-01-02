<script lang="ts">
  import Icon from "../Icon.svelte";
  import { bagFullTitle } from "../../shared/bag-title";
  import { hasFrozenDoses } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";

  let { bag, compact = false, coffeeName = true, shared = false }: {
    bag: Bag;
    compact?: boolean;
    coffeeName?: boolean;
    shared?: boolean;
  } = $props();
  const title = $derived(bagFullTitle(bag, coffeeName));
  const frozenDoses = $derived(hasFrozenDoses(bag));
</script>

<button
  type="button"
  class={["aria-disabled:cursor-progress aria-disabled:opacity-60", compact
    ? "inline-flex size-7 items-center justify-center rounded border border-transparent bg-surface text-muted transition-colors duration-150 motion-reduce:transition-none hover:border-line hover:bg-sunken hover:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    : "btn btn-small btn-quiet px-2 lg:pointer-coarse:min-w-11 max-lg:relative max-lg:size-8 max-lg:min-h-0 max-lg:border-transparent max-lg:bg-sunken max-lg:p-0 max-lg:hover:bg-line max-lg:pointer-coarse:after:absolute max-lg:pointer-coarse:after:-inset-1.5 max-lg:pointer-coarse:after:content-['']"]}
  popovertarget={shared ? "bag-menu" : `bag-menu-${bag.id}`}
  aria-haspopup="menu"
  aria-expanded="false"
  aria-label={`Actions for ${title}`}
  data-bag-menu-button
  data-bag-id={shared ? bag.id : undefined}
  data-bag-state={shared ? bag.state : undefined}
  data-bag-name={shared ? title : undefined}
  data-has-frozen-doses={shared ? String(frozenDoses) : undefined}
>
  <Icon name="dots-three" size={20} />
</button>
