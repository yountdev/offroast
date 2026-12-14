<script lang="ts">
  import Icon, { type IconName } from "../Icon.svelte";
  import { hasFrozenDoses } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";

  interface Props {
    bag: Bag;
    place: string;
    compact?: boolean;
  }

  let { bag, place, compact = false }: Props = $props();
  type Item = [action: string, label: string, icon: IconName];
  const finish: Item = ["empty", "Mark empty", "check-circle"];
  const seal: Item = ["seal", "Mark sealed", "package"];
  const items: Item[] = $derived(
    bag.state === "frozen"
      ? [
          ["thaw-open", "Thaw & open", "coffee"],
          ["thaw-seal", "Thaw", "package"],
          ["thaw-empty", "Thaw & finish", "check-circle"],
        ]
      : bag.state === "sealed"
        ? [["open", "Open", "coffee"], ["freeze", "Freeze", "snowflake"], finish]
        : bag.state === "empty"
          ? [["open", "Reopen", "coffee"], seal]
          : hasFrozenDoses(bag)
            ? [["thaw-doses", "Thaw doses", "sun"], finish]
            : [seal, ["freeze", "Freeze bag", "snowflake"], ["freeze-doses", "Freeze single doses", "test-tube"], finish],
  );
  const menuId = $derived(`bag-menu-${place}-${bag.id}`);
</script>

{#if items.length > 0}
  <button
    type="button"
    class={compact
      ? "inline-flex size-7 items-center justify-center rounded border border-transparent bg-surface text-muted transition-colors duration-150 motion-reduce:transition-none hover:border-line hover:bg-sunken hover:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      : "btn btn-small btn-quiet px-2 pointer-coarse:min-w-11"}
    popovertarget={menuId}
    aria-haspopup="menu"
    aria-expanded="false"
    aria-label={`Actions for ${bag.name}`}
    data-bag-menu-button
  >
    <Icon name="dots-three" size={20} />
  </button>
  <div id={menuId} popover role="menu" class="bag-menu" data-bag-menu>
    <p class="bag-menu-title" aria-hidden="true">{bag.name}</p>
    {#each items as [action, label, icon]}<button
        type="button"
        role="menuitem"
        class="bag-menu-item"
        data-bag-action={action}
        data-id={bag.id}
        data-prev-state={bag.state}
        data-bag-name={bag.name}
      >
        <Icon name={icon} size={17} />
        {label}
      </button>{/each}
  </div>
{/if}
