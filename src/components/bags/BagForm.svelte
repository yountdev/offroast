<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { AGTRON_RANGE, ROAST_LEVEL_LABEL, ROAST_LEVELS } from "../../shared/rest-window";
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
    cancelHref?: string;
    suppressUnload?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
    footerRight?: Snippet;
  }

  let {
    initial,
    lists,
    today,
    frozen = false,
    submitLabel,
    submit,
    onCancel,
    cancelHref,
    suppressUnload = false,
    onDirtyChange,
    footerRight,
  }: Props = $props();

  const formId = $props.id();
  let values = $state<BagValues>(untrack(() => structuredClone(initial)));
  let amount = $state(untrack(() => String(initial.amount_g)));
  let busy = $state(false);
  let allowUnload = false;
  let error = $state("");
  let fieldError = $state<"name" | "amount" | "product_url" | "agtron" | "rest_days" | null>(null);
  let confirmDiscard = $state(false);

  let nameInput: HTMLInputElement;
  let amountInput: HTMLInputElement;
  let urlInput: HTMLInputElement;
  let agtronInput: HTMLInputElement;
  let restInput: HTMLInputElement;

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
  let agtron = $state(untrack(() => (initial.agtron == null ? "" : String(initial.agtron))));
  let restDays = $state(untrack(() => (initial.rest_days == null ? "" : String(initial.rest_days))));

  const roasterRest = $derived(lists.roasters.find((r) => r.name === values.roaster)?.rest_days ?? null);
  const agtronLevel = $derived.by(() => {
    const n = Number(agtron);
    if (!agtron.trim() || !Number.isFinite(n)) return null;
    return ROAST_LEVELS.find((l) => n >= AGTRON_RANGE[l][0]) ?? "dark";
  });

  function wholeOrNull(text: string, max: number): number | null | undefined {
    const t = text.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : undefined;
  }

  const initialSnapshot = untrack(() =>
    JSON.stringify({
      ...initial,
      amount_g: String(initial.amount_g),
      roast_date: initial.roast_date ?? "",
      decaf_method: initial.decaf_method ?? "",
      low_caf_reason: initial.low_caf_reason ?? "",
      product_url: initial.product_url ?? "",
      agtron: initial.agtron == null ? "" : String(initial.agtron),
      rest_days: initial.rest_days == null ? "" : String(initial.rest_days),
    }),
  );

  const dirty = $derived(
    JSON.stringify({
      ...values,
      amount_g: amount,
      roast_date: values.roast_date || "",
      decaf_method: decafMethod,
      low_caf_reason: lowCafReason,
      product_url: productUrl,
      agtron,
      rest_days: restDays,
    }) !== initialSnapshot,
  );

  $effect(() => {
    onDirtyChange?.(dirty);
    if (!dirty) confirmDiscard = false;
  });

  $effect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowUnload || suppressUnload || !dirty) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  });

  function handleCancel() {
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      return;
    }
    if (onCancel) {
      onCancel();
    } else if (cancelHref) {
      allowUnload = true;
      location.assign(cancelHref);
    }
  }

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    const grams = Number(amount);
    if (!values.name.trim()) {
      fieldError = "name";
      error = "Give the bag a name.";
      nameInput?.focus();
      return;
    }
    if (!Number.isInteger(grams) || grams <= 0) {
      fieldError = "amount";
      error = "Weight needs to be a whole number of grams.";
      amountInput?.focus();
      return;
    }
    const trimmedUrl = productUrl.trim();
    if (trimmedUrl && !/^https?:\/\/.+/i.test(trimmedUrl)) {
      fieldError = "product_url";
      error = "Product URL needs to start with http:// or https://.";
      urlInput?.focus();
      return;
    }
    const agtronValue = wholeOrNull(agtron, 150);
    if (agtronValue === undefined) {
      fieldError = "agtron";
      error = "Agtron needs to be a whole number from 0 to 150.";
      agtronInput?.focus();
      return;
    }
    const restValue = wholeOrNull(restDays, 365);
    if (restValue === undefined) {
      fieldError = "rest_days";
      error = "Rest needs to be a whole number of days, up to 365.";
      restInput?.focus();
      return;
    }
    busy = true;
    allowUnload = true;
    error = "";
    fieldError = null;
    try {
      const message = await submit({
        ...$state.snapshot(values),
        name: values.name.trim(),
        decaf_method: values.caffeine === "regular" ? null : decafMethod.trim() || null,
        low_caf_reason: values.caffeine === "low_caf" ? lowCafReason.trim() || null : null,
        product_url: trimmedUrl || null,
        amount_g: grams,
        roast_date: values.roast_date || null,
        agtron: agtronValue,
        rest_days: restValue,
      });
      if (message) {
        allowUnload = false;
        error = message;
      }
    } catch (err) {
      allowUnload = false;
      error = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      busy = false;
    }
  }
</script>

<form class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4" {onsubmit} novalidate>
  <label class="stack col-span-full">
    Name
    <input
      bind:this={nameInput}
      class="field"
      bind:value={values.name}
      required
      autocapitalize="words"
      placeholder="Kamwangi AA"
      aria-invalid={fieldError === "name" ? "true" : undefined}
      aria-describedby={fieldError === "name" ? `${formId}-error` : undefined}
      oninput={() => {
        if (fieldError === "name") fieldError = null;
      }}
    />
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

  <div class="grid grid-cols-2 gap-3">
    <div class="grid content-start gap-1.5">
      <label class="stack">
        Weight (g)
        <input
          bind:this={amountInput}
          class="field"
          inputmode="numeric"
          pattern="[0-9]*"
          bind:value={amount}
          aria-invalid={fieldError === "amount" ? "true" : undefined}
          aria-describedby={fieldError === "amount" ? `${formId}-error` : undefined}
          oninput={() => {
            if (fieldError === "amount") fieldError = null;
          }}
        />
      </label>
      <div class="flex flex-wrap gap-1 font-ui">
        {#each [100, 200, 250, 300] as preset (preset)}
          <button
            type="button"
            class={`cursor-pointer rounded border px-2 py-0.5 text-[0.78rem] tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:min-h-9 pointer-coarse:px-2.5 ${amount === String(preset) ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
            onclick={() => {
              amount = String(preset);
              if (fieldError === "amount") fieldError = null;
            }}
          >
            {preset}g
          </button>
        {/each}
      </div>
    </div>
    <div class="grid content-start gap-1.5">
      <label class="stack">
        Roast date
        <input class="field pr-2" type="date" max={today} bind:value={values.roast_date} />
      </label>
      {#if values.roast_date !== today}
        <div>
          <button
            type="button"
            class="cursor-pointer rounded border border-line bg-surface px-2 py-0.5 font-ui text-[0.78rem] text-muted transition-colors motion-reduce:transition-none hover:border-muted hover:text-ink pointer-coarse:min-h-9 pointer-coarse:px-2.5"
            onclick={() => (values.roast_date = today)}
          >
            Today
          </button>
        </div>
      {/if}
    </div>
  </div>

  <fieldset class="col-span-full m-0 border-0 p-0">
    <legend class="stack mb-[0.35rem] p-0">Roast level</legend>
    <div class="flex flex-wrap gap-1 font-ui">
      {#each ROAST_LEVELS as level (level)}
        <button
          type="button"
          aria-pressed={values.roast_level === level}
          class={`cursor-pointer rounded border px-2.5 py-1 text-[0.85rem] transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${values.roast_level === level ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
          onclick={() => (values.roast_level = values.roast_level === level ? null : level)}
        >
          {ROAST_LEVEL_LABEL[level]}
        </button>
      {/each}
    </div>
    <small class="muted mt-1 block">Sets the rest window. Leave it blank to hide the window. Tap again to clear.</small>
  </fieldset>

  <div class="col-span-full grid grid-cols-2 gap-3">
    <label class="stack">
      Agtron (ground)
      <input
        bind:this={agtronInput}
        class="field"
        inputmode="numeric"
        pattern="[0-9]*"
        bind:value={agtron}
        placeholder="Optional"
        aria-invalid={fieldError === "agtron" ? "true" : undefined}
        aria-describedby={fieldError === "agtron" ? `${formId}-error` : undefined}
        oninput={() => {
          if (fieldError === "agtron") fieldError = null;
        }}
      />
      {#if agtronLevel && agtronLevel !== values.roast_level}
        <small class="muted">
          Reads as {ROAST_LEVEL_LABEL[agtronLevel].toLowerCase()}.
          <button type="button" class="cursor-pointer border-0 bg-transparent p-0 font-ui text-ink underline pointer-coarse:min-h-11 pointer-coarse:min-w-11" onclick={() => (values.roast_level = agtronLevel)}>Use it</button>
        </small>
      {/if}
    </label>
    <label class="stack">
      Rest (days)
      <input
        bind:this={restInput}
        class="field"
        inputmode="numeric"
        pattern="[0-9]*"
        bind:value={restDays}
        placeholder={roasterRest != null ? `${roasterRest} (roaster)` : "Optional"}
        aria-invalid={fieldError === "rest_days" ? "true" : undefined}
        aria-describedby={fieldError === "rest_days" ? `${formId}-error` : undefined}
        oninput={() => {
          if (fieldError === "rest_days") fieldError = null;
        }}
      />
      <small class="muted">Only if the bag says something different.</small>
    </label>
  </div>

  <label class="stack col-span-full">
    Product URL
    <input
      bind:this={urlInput}
      class="field"
      type="url"
      bind:value={productUrl}
      placeholder="https://roaster.com/products/..."
      aria-invalid={fieldError === "product_url" ? "true" : undefined}
      aria-describedby={fieldError === "product_url" ? `${formId}-error` : undefined}
      oninput={() => {
        if (fieldError === "product_url") fieldError = null;
      }}
    />
    <small class="muted">Optional. Off Roast fetches and caches the product photo from this page.</small>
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
    {#if error}<p id={`${formId}-error`} class="note note-error" role="alert">{error}</p>{/if}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        {#if onCancel || cancelHref}
          {#if confirmDiscard}
            <span class="font-ui text-[0.88rem] text-muted">Discard unsaved changes?</span>
            <button class="btn btn-small btn-danger" type="button" disabled={busy} onclick={handleCancel}>Discard</button>
            <button class="btn btn-small btn-quiet" type="button" disabled={busy} onclick={() => (confirmDiscard = false)}>Keep editing</button>
          {:else}
            <button class="btn btn-quiet" type="button" disabled={busy} onclick={handleCancel}>Cancel</button>
          {/if}
        {/if}
      </div>
      {#if footerRight}
        {@render footerRight()}
      {/if}
    </div>
  </div>
</form>
