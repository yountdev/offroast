<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";

  let { initial }: { initial: { weekly_grams: number; other_threshold: number } } = $props();

  let weekly = $state(untrack(() => initial.weekly_grams));
  let threshold = $state(untrack(() => initial.other_threshold));
  let busy = $state(false);
  let error = $state("");

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    if (!Number.isInteger(weekly) || weekly < 1) return void (error = "Weekly grams needs to be a whole number above 0.");
    if (!Number.isInteger(threshold) || threshold < 0) return void (error = "The Other cutoff needs to be a whole number.");
    busy = true;
    const { error: err } = await actions.settings.update({ weekly_grams: weekly, other_threshold: threshold });
    busy = false;
    if (err) error = err.message;
    else location.reload();
  }
</script>

<form onsubmit={save}>
  <label class="stack">
    <span>Grams per week</span>
    <input class="field" type="number" min="1" step="1" inputmode="numeric" bind:value={weekly} />
    <small class="muted">Used for the weeks-of-coffee estimate in the header.</small>
  </label>
  <label class="stack">
    <span>Other bar cutoff</span>
    <input class="field" type="number" min="0" step="1" inputmode="numeric" bind:value={threshold} />
    <small class="muted">Roasters with this many bags or fewer share one Other bar on the Roasters chart.</small>
  </label>
  {#if error}<p class="note error" role="alert">{error}</p>{/if}
  <button class="btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
</form>

<style>
  form {
    display: grid;
    gap: 1rem;
  }
  .field {
    max-width: 10rem;
  }
  button {
    justify-self: start;
  }
</style>
