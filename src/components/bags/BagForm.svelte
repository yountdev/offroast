<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import Picker from "./Picker.svelte";
  import type { BagValues, PickerLists } from "./types";

  interface Props {
    initial: BagValues;
    lists: PickerLists;
    today: string;
    frozen?: boolean;
    submitLabel: string;
    submit: (values: BagValues) => Promise<string | null>;
    onCancel?: () => void;
    footerRight?: Snippet;
  }

  let { initial, lists, today, frozen = false, submitLabel, submit, onCancel, footerRight }: Props = $props();

  let values = $state<BagValues>(untrack(() => structuredClone(initial)));
  let amount = $state(untrack(() => String(initial.amount_g)));
  let busy = $state(false);
  let error = $state("");

  const states = [
    { value: "sealed", label: "Sealed", tone: "blue" },
    { value: "open", label: "Open", tone: "green" },
    { value: "empty", label: "Empty", tone: "gray" },
  ] as const;

  const caffeineLevels = [
    { value: "regular", label: "Regular" },
    { value: "low_caf", label: "Low-caf" },
    { value: "decaf", label: "Decaf" },
  ] as const;

  const decafMethods = ["Sugarcane EA", "Ethyl Acetate", "Swiss Water", "Mountain Water", "CO₂"];
  const lowCafReasons = ["Low-caf variety", "Species (Eugenioides)", "Half-caf blend", "Laurina", "Aramosa", "Blend"];

  let decafMethod = $state(untrack(() => initial.decaf_method ?? ""));
  let lowCafReason = $state(untrack(() => initial.low_caf_reason ?? ""));
  let productUrl = $state(untrack(() => initial.product_url ?? ""));

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    const grams = Number(amount);
    if (!values.name.trim()) return void (error = "Give the bag a name.");
    if (!Number.isInteger(grams) || grams <= 0) return void (error = "Weight needs to be a whole number of grams.");
    const trimmedUrl = productUrl.trim();
    if (trimmedUrl && !/^https?:\/\/.+/i.test(trimmedUrl)) {
      return void (error = "Product URL needs to start with http:// or https://.");
    }
    busy = true;
    error = "";
    const message = await submit({
      ...$state.snapshot(values),
      name: values.name.trim(),
      decaf_method: values.caffeine === "regular" ? null : decafMethod.trim() || null,
      low_caf_reason: values.caffeine === "low_caf" ? lowCafReason.trim() || null : null,
      product_url: trimmedUrl || null,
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
            class={`tone-${s.tone} grid min-h-[2.6rem] flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.state === s.value ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
          >
            <input type="radio" name="state" value={s.value} bind:group={values.state} class="sr-only" />
            {s.label}
          </label>
        {/each}
      </div>
    {/if}
  </fieldset>

  <fieldset class="col-span-full m-0 border-0 p-0">
    <legend class="stack mb-[0.35rem] p-0">Caffeine</legend>
    <div class="flex gap-[0.4rem]">
      {#each caffeineLevels as c (c.value)}
        <label
          class={`grid min-h-[2.6rem] flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.caffeine === c.value ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
        >
          <input type="radio" name="caffeine" value={c.value} bind:group={values.caffeine} class="sr-only" />
          {c.label}
        </label>
      {/each}
    </div>
  </fieldset>

  {#if values.caffeine !== "regular"}
    <div class="col-span-full grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
      {#if values.caffeine === "low_caf"}
        <label class="stack">
          Reason for low-caf
          <input
            class="field"
            list="low-caf-reasons"
            bind:value={lowCafReason}
            placeholder="Low-caf variety, half-caf blend…"
          />
          <datalist id="low-caf-reasons">
            {#each lowCafReasons as r (r)}<option value={r}></option>{/each}
          </datalist>
        </label>
      {/if}
      <label class="stack">
        Decaf process
        <input
          class="field"
          list="decaf-methods"
          bind:value={decafMethod}
          placeholder="Sugarcane EA, Swiss Water, CO₂…"
        />
        <datalist id="decaf-methods">
          {#each decafMethods as m (m)}<option value={m}></option>{/each}
        </datalist>
      </label>
    </div>
  {/if}

  <hr class="col-span-full my-1 border-0 border-t border-line" />

  <Picker label="Roaster" options={lists.roasters} bind:value={values.roaster} />
  <Picker label="Origin" options={lists.origins} bind:value={values.origin} />
  <Picker label="Source" options={lists.sources} bind:value={values.source} />

  <div class="grid grid-cols-2 gap-3">
    <label class="stack">
      Weight (g)
      <input class="field" inputmode="numeric" pattern="[0-9]*" bind:value={amount} />
    </label>
    <label class="stack">
      Roast date
      <input class="field pr-2" type="date" max={today} bind:value={values.roast_date} />
    </label>
  </div>

  <label class="stack col-span-full">
    Product URL
    <input class="field" type="url" bind:value={productUrl} placeholder="https://roaster.com/products/..." />
    <small class="muted">Optional. Parchment fetches and caches the product photo from this page.</small>
  </label>

  <hr class="col-span-full my-1 border-0 border-t border-line" />

  <div class="col-span-full">
    <Picker label="Process" options={lists.processing} multiple casing="title" bind:value={values.processing} />
  </div>
  <div class="col-span-full">
    <Picker label="Variety" options={lists.varietals} multiple casing="title" bind:value={values.varietals} />
  </div>
  <div class="col-span-full">
    <Picker label="Tasting notes" options={lists.tasting_notes} multiple colored casing="sentence" bind:value={values.tasting_notes} />
  </div>

  <div class="col-span-full mt-2 grid gap-[0.6rem] border-t border-line pt-4">
    {#if error}<p class="note note-error" role="alert">{error}</p>{/if}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        {#if onCancel}
          <button class="btn btn-quiet" type="button" disabled={busy} onclick={onCancel}>Cancel</button>
        {/if}
      </div>
      {#if footerRight}
        {@render footerRight()}
      {/if}
    </div>
  </div>
</form>
