<script lang="ts">
  import FieldStatus from "./FieldStatus.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import { actions } from "../lib/client";
  import { showSettingsValue } from "../lib/settings-value";
  import { setKeyboardShortcutsEnabled } from "../lib/shortcuts";
  import { untrack, type Snippet } from "svelte";

  type Key = "show_roast_level" | "rewind_enabled" | "price_tracking" | "agtron_enabled" | "up_next_enabled" | "coffee_name_enabled" | "keyboard_shortcuts_enabled";
  type Item = { key: Key; title: string; hint: string; on: boolean };
  type Status = "idle" | "saving" | "saved" | "error";

  let { items, onchange, children }: { items: Item[]; onchange?: (key: Key, on: boolean) => void; children?: Snippet } = $props();

  let values = $state(untrack(() => Object.fromEntries(items.map((i) => [i.key, i.on])) as Partial<Record<Key, boolean>>));
  let status = $state<Partial<Record<Key, Status>>>({});
  let errors = $state<Partial<Record<Key, string>>>({});
  const timers = new Map<Key, ReturnType<typeof setTimeout>>();

  $effect(() => () => {
    for (const timer of timers.values()) clearTimeout(timer);
  });

  async function toggle(key: Key) {
    if (status[key] === "saving") return;
    const next = !values[key];
    clearTimeout(timers.get(key));
    status[key] = "saving";
    errors[key] = "";
    try {
      const { error: err } = await actions.settings.update({ [key]: next });
      if (err) throw new Error(err.message);
      values[key] = next;
      if (key === "price_tracking") showSettingsValue("prices", next);
      if (key === "rewind_enabled") {
        document.querySelectorAll<HTMLElement>("[data-rewind-nav]").forEach((el) => el.style.setProperty("display", next ? "" : "none"));
      } else if (key === "keyboard_shortcuts_enabled") {
        setKeyboardShortcutsEnabled(next);
        const main = document.getElementById("main-content");
        if (main) main.dataset.keyboardShortcuts = next ? "1" : "0";
      }
      onchange?.(key, next);
      status[key] = "saved";
      timers.set(
        key,
        setTimeout(() => {
          if (status[key] === "saved") status[key] = "idle";
        }, 2000),
      );
    } catch (err) {
      status[key] = "error";
      errors[key] = err instanceof Error ? err.message : "Couldn’t save.";
    }
  }
</script>

<div class="settings-panel">
  {#each items as item (item.key)}
    {const on = $derived(!!values[item.key])}
    {const s = $derived(status[item.key] ?? "idle")}
    <div class="settings-row">
      <div class="settings-row-text">
        <span id={`${item.key}-label`} class="settings-row-title">{item.title}</span>
        <span id={`${item.key}-hint`} class="settings-row-hint">{item.hint}</span>
      </div>
      <div class="settings-row-control">
        <FieldStatus status={s} inline />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${item.key}-label`}
          aria-describedby={errors[item.key] ? `${item.key}-hint ${item.key}-error` : `${item.key}-hint`}
          aria-disabled={s === "saving" || undefined}
          class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-progress aria-disabled:opacity-60 ${on ? "before:bg-accent" : "before:bg-switch-off"}`}
          onclick={() => toggle(item.key)}
        >
          <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface transition-transform duration-150 motion-reduce:transition-none ${on ? "translate-x-5" : ""}`}></span>
        </button>
      </div>
      <LiveStatus
        id={`${item.key}-error`}
        message={errors[item.key] ?? ""}
        politeness="alert"
        visibility="visible"
        class="note note-error block w-full empty:hidden"
      />
    </div>
  {/each}
  {@render children?.()}
</div>
