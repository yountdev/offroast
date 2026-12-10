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

<form class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4" {onsubmit} novalidate>
  <label class="stack col-span-full">
    Name
    <input class="field" bind:value={values.name} required autocapitalize="words" placeholder="Kamwangi AA" />
  </label>

  <fieldset class="col-span-full m-0 border-0 p-0">
    <legend class="stack mb-[0.35rem] p-0">State</legend>
    {#if frozen}
      <p class="muted m-0">Frozen. Thaw it to change the state.</p>
    {:else}
      <div class="flex gap-[0.4rem]">
        {#each states as s (s.value)}
          <label
            class={`tone-${s.tone} grid min-h-[2.6rem] flex-1 cursor-pointer place-items-center rounded-md border font-ui focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.state === s.value ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
          >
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

  <div class="grid grid-cols-2 gap-3">
    <label class="stack">
      Amount (g)
      <input class="field" inputmode="numeric" pattern="[0-9]*" bind:value={amount} />
    </label>
    <label class="stack">
      Roast date
      <input class="field pr-2" type="date" max={today} bind:value={values.roast_date} />
    </label>
  </div>

  <div class="col-span-full">
    <Picker label="Processing" options={lists.processing} multiple bind:value={values.processing} />
  </div>
  <div class="col-span-full">
    <Picker label="Varietal" options={lists.varietals} multiple bind:value={values.varietals} />
  </div>
  <div class="col-span-full">
    <Picker label="Tasting notes" options={lists.tasting_notes} multiple colored bind:value={values.tasting_notes} />
  </div>

  <div class="col-span-full grid justify-items-start gap-[0.6rem]">
    {#if error}<p class="note note-error" role="alert">{error}</p>{/if}
    <button class="btn" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
  </div>
</form>
