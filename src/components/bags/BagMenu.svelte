<script lang="ts">
  import Icon, { type IconName } from "../Icon.svelte";
  import { hasFrozenDoses } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";

  let { bag }: { bag: Bag } = $props();
  type Item = [action: string, label: string, icon: IconName];
  const finish: Item = ["empty", "Mark empty", "check-circle"];
  const seal: Item = ["seal", "Mark sealed", "package"];
  const items: Item[] = $derived(
    bag.state === "frozen"
      ? [
          ["thaw-open", "Thaw & open", "scissors"],
          ["thaw-seal", "Thaw", "box-arrow-up"],
          ["thaw-empty", "Thaw & finish", "check-circle"],
        ]
      : bag.state === "sealed"
        ? [["open", "Open", "scissors"], ["freeze", "Freeze", "snowflake"], finish]
        : bag.state === "empty"
          ? [["open", "Reopen", "arrow-counter-clockwise"], seal]
          : hasFrozenDoses(bag)
            ? [["thaw-doses", "Thaw doses", "box-arrow-up"], finish]
            : [seal, ["freeze", "Freeze bag", "snowflake"], ["freeze-doses", "Freeze single doses", "test-tube"], finish],
  );
</script>

{#if items.length > 0}
  <div id={`bag-menu-${bag.id}`} popover role="menu" class="bag-menu" data-bag-menu>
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
