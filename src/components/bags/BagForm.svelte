<script lang="ts">
  import { untrack } from "svelte";
  import Picker from "./Picker.svelte";
  import type { BagValues, PickerLists } from "./types";

  interface Props {
    initial: BagValues;
    lists: PickerLists;
    today: string;
    frozen?: boolean;
    submitLabel: string;
    submit: (values: BagValues) => Promise<string | null>;
  }

  let { initial, lists, today, frozen = false, submitLabel, submit }: Props = $props();

  let values = $state<BagValues>(untrack(() => structuredClone(initial)));
  let amount = $state(untrack(() => String(initial.amount_g)));
  let busy = $state(false);
  let error = $state("");

  const states = [
    { value: "sealed", label: "Sealed", tone: "blue" },
    { value: "open", label: "Open", tone: "green" },
    { value: "empty", label: "Empty", tone: "gray" },
  ] as const;

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    const grams = Number(amount);
    if (!values.name.trim()) return void (error = "Give the bag a name.");
    if (!Number.isInteger(grams) || grams <= 0) return void (error = "Amount needs to be a whole number of grams.");
    busy = true;
    error = "";
    const message = await submit({
      ...$state.snapshot(values),
      name: values.name.trim(),
      amount_g: grams,
      roast_date: values.roast_date || null,
    });
    busy = false;
    if (message) error = message;
  }
</script>

<form class="bag-form" {onsubmit} novalidate>
  <label class="stack wide">
    Name
    <input class="field" bind:value={values.name} required autocapitalize="words" placeholder="Kamwangi AA" />
  </label>

  <fieldset class="wide">
    <legend class="stack">State</legend>
    {#if frozen}
      <p class="muted frozen">Frozen. Thaw it to change the state.</p>
    {:else}
      <div class="segments">
        {#each states as s (s.value)}
          <label class={`segment tone-${s.tone}`} class:on={values.state === s.value}>
            <input type="radio" name="state" value={s.value} bind:group={values.state} class="sr-only" />
            {s.label}
          </label>
        {/each}
      </div>
    {/if}
  </fieldset>

  <Picker label="Roaster" options={lists.roasters} bind:value={values.roaster} />
  <Picker label="Origin" options={lists.origins} bind:value={values.origin} />
  <Picker label="Source" options={lists.sources} bind:value={values.source} />

  <div class="pair">
    <label class="stack">
      Amount (g)
      <input class="field" inputmode="numeric" pattern="[0-9]*" bind:value={amount} />
    </label>
    <label class="stack">
      Roast date
      <input class="field" type="date" max={today} bind:value={values.roast_date} />
    </label>
  </div>

  <div class="wide">
    <Picker label="Processing" options={lists.processing} multiple bind:value={values.processing} />
  </div>
  <div class="wide">
    <Picker label="Varietal" options={lists.varietals} multiple bind:value={values.varietals} />
  </div>
  <div class="wide">
    <Picker label="Tasting notes" options={lists.tasting_notes} multiple colored bind:value={values.tasting_notes} />
  </div>

  <div class="wide actions">
    {#if error}<p class="note error" role="alert">{error}</p>{/if}
    <button class="btn" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
  </div>
</form>

<style>
  .bag-form {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: 1rem;
  }
  .wide {
    grid-column: 1 / -1;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 0.35rem;
    padding: 0;
  }
  .segments {
    display: flex;
    gap: 0.4rem;
  }
  .segment {
    flex: 1;
    display: grid;
    place-items: center;
    min-height: 2.6rem;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--surface);
    color: var(--muted);
    font-family: var(--font-ui);
    cursor: pointer;
  }
  .segment.on {
    border-color: var(--tone-fg);
    background: var(--tone-bg);
    color: var(--tone-fg);
    font-weight: 600;
  }
  .segment:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .frozen {
    margin: 0;
  }
  input[type="date"].field {
    padding-right: 0.5rem;
  }
  .actions {
    display: grid;
    gap: 0.6rem;
    justify-items: start;
  }
</style>
