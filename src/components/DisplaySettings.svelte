<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";

  let { showRoastLevel }: { showRoastLevel: boolean } = $props();

  let on = $state(untrack(() => showRoastLevel));
  let busy = $state(false);
  let error = $state("");

  async function toggle() {
    if (busy) return;
    const next = !on;
    busy = true;
    error = "";
    try {
      const { error: err } = await actions.settings.update({ show_roast_level: next });
      if (err) throw new Error(err.message);
      on = next;
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn’t save.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="settings-panel">
  <div class="settings-row">
    <div class="settings-row-text">
      <span id="roast-level-label" class="settings-row-title">Show roast level</span>
      <span id="roast-level-hint" class="settings-row-hint">
        Shown under the roast date on Queue and History, with the Agtron number when there is one, and as a short tag (UL to D) on Board cards.
      </span>
    </div>
    <div class="settings-row-control">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="roast-level-label"
        aria-describedby="roast-level-hint"
        disabled={busy}
        class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress disabled:opacity-60 ${on ? "before:bg-accent" : "before:bg-switch-off"}`}
        onclick={toggle}
      >
        <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface transition-transform duration-150 motion-reduce:transition-none ${on ? "translate-x-5" : ""}`}></span>
      </button>
    </div>
  </div>
  {#if error}
    <div class="settings-row"><p class="note note-error" role="alert">{error}</p></div>
  {/if}
</div>
