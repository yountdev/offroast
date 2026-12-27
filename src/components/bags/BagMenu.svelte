<script lang="ts">
  import Icon from "../Icon.svelte";
  import { bagMenuItems } from "../../shared/bag-menu";
  import { bagTitle } from "../../shared/bag-title";
  import { hasFrozenDoses } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";

  type Props =
    | { shared: true; bag?: undefined; coffeeName?: boolean }
    | { shared?: false; bag: Bag; coffeeName?: boolean };

  let { bag, coffeeName = true, shared = false }: Props = $props();
  const title = $derived(bag ? bagTitle(bag, coffeeName) : "");
  const items = $derived(bag ? bagMenuItems(bag.state, hasFrozenDoses(bag)) : []);
</script>

{#if shared}
  <div id="bag-menu" popover role="menu" aria-labelledby="bag-menu-title" class="bag-menu" data-bag-menu data-shared-bag-menu>
    <p id="bag-menu-title" class="bag-menu-title"></p>
  </div>
{:else if bag && items.length > 0}
  <div id={`bag-menu-${bag.id}`} popover role="menu" aria-labelledby={`bag-menu-title-${bag.id}`} class="bag-menu" data-bag-menu>
    <p id={`bag-menu-title-${bag.id}`} class="bag-menu-title">{title}</p>
    {#each items as item}<button
        type="button"
        role="menuitem"
        class="bag-menu-item"
        data-bag-action={item.action}
        data-id={bag.id}
        data-prev-state={bag.state}
        data-bag-name={title}
      >
        <Icon name={item.icon} size={17} />
        {item.label}
      </button>{/each}
  </div>
{/if}
