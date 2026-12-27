<script lang="ts">
  import { actions } from "../lib/client";
  import { setKeyboardShortcutsEnabled } from "../lib/shortcuts";
  import { untrack } from "svelte";

  type Key = "show_roast_level" | "rewind_enabled" | "price_tracking" | "agtron_enabled" | "up_next_enabled" | "coffee_name_enabled" | "keyboard_shortcuts_enabled";
  type Item = { key: Key; title: string; hint: string; on: boolean };

  let { items, onchange }: { items: Item[]; onchange?: (key: Key, on: boolean) => void } = $props();

  let values = $state(untrack(() => Object.fromEntries(items.map((i) => [i.key, i.on])) as Partial<Record<Key, boolean>>));
  let busy = $state<Key | null>(null);
  let error = $state("");

  async function toggle(key: Key) {
    if (busy) return;
    const next = !values[key];
    busy = key;
    error = "";
    try {
      const { error: err } = await actions.settings.update({ [key]: next });
      if (err) throw new Error(err.message);
      values[key] = next;
      if (key === "rewind_enabled") {
        document.querySelectorAll<HTMLElement>("[data-rewind-nav]").forEach((el) => el.style.setProperty("display", next ? "" : "none"));
      } else if (key === "keyboard_shortcuts_enabled") {
        setKeyboardShortcutsEnabled(next);
        const main = document.getElementById("main-content");
        if (main) main.dataset.keyboardShortcuts = next ? "1" : "0";
      }
      onchange?.(key, next);
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn’t save.";
    } finally {
      busy = null;
    }
  }
</script>

<div class="settings-panel">
  {#each items as item (item.key)}
    {const on = $derived(!!values[item.key])}
    <div class="settings-row">
      <div class="settings-row-text">
        <span id={`${item.key}-label`} class="settings-row-title">{item.title}</span>
        <span id={`${item.key}-hint`} class="settings-row-hint">{item.hint}</span>
      </div>
      <div class="settings-row-control">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${item.key}-label`}
          aria-describedby={`${item.key}-hint`}
          disabled={busy === item.key}
          class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress disabled:opacity-60 ${on ? "before:bg-accent" : "before:bg-switch-off"}`}
          onclick={() => toggle(item.key)}
        >
          <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface transition-transform duration-150 motion-reduce:transition-none ${on ? "translate-x-5" : ""}`}></span>
        </button>
      </div>
    </div>
  {/each}
  {#if error}
    <div class="settings-row"><p class="note note-error" role="alert">{error}</p></div>
  {/if}
</div>
