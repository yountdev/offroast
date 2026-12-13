<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { AGTRON_RANGE, ROAST_LEVEL_LABEL, ROAST_LEVELS, type RoastLevel } from "../../shared/rest-window";
  import { findRoaster } from "../../shared/roaster-catalog";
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

  const knownRoaster = $derived(lists.roasters.find((r) => r.name.toLowerCase() === values.roaster?.toLowerCase()));
  const roasterRest = $derived(knownRoaster ? (knownRoaster.rest_days ?? null) : (findRoaster(values.roaster)?.rest_days ?? null));

  // A level filled in from the roaster follows later roaster changes until the user picks one.
  let levelFromRoaster = $state(false);
  let lastRoaster = untrack(() => initial.roaster);
  $effect(() => {
    const roaster = values.roaster;
    if (roaster === lastRoaster) return;
    lastRoaster = roaster;
    untrack(() => {
      if (values.roast_level !== null && !levelFromRoaster) return;
      const level = findRoaster(roaster)?.level ?? null;
      values.roast_level = level;
      levelFromRoaster = level !== null;
    });
  });
  const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  const regionOptions = $derived.by(() => {
    const seen = new Set<string>();
    return lists.regions.filter((r) => {
      const key = r.name.toLowerCase();
      if ((values.origin && !sameText(r.origin, values.origin)) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

  // A region picked for one origin is cleared when the origin changes to one it isn't known under.
  let lastOrigin = untrack(() => initial.origin);
  $effect(() => {
    const origin = values.origin;
    if (sameText(origin, lastOrigin)) return;
    const previous = lastOrigin;
    lastOrigin = origin;
    untrack(() => {
      if (!previous || !values.region) return;
      const knownBefore = lists.regions.some((r) => sameText(r.name, values.region) && sameText(r.origin, previous));
      const knownNow = lists.regions.some((r) => sameText(r.name, values.region) && sameText(r.origin, origin));
      if (knownBefore && !knownNow) values.region = null;
    });
  });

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

  function clearFieldError(field: NonNullable<typeof fieldError>) {
    if (fieldError === field) {
      fieldError = null;
      error = "";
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
  <div class="stack col-span-full">
    <label for={`${formId}-name`}>Name</label>
    <input
      id={`${formId}-name`}
      bind:this={nameInput}
      class="field"
      bind:value={values.name}
      required
      autocapitalize="words"
      placeholder="Kamwangi AA"
      aria-invalid={fieldError === "name" ? "true" : undefined}
      aria-describedby={fieldError === "name" ? `${formId}-name-error` : undefined}
      oninput={() => clearFieldError("name")}
    />
    {#if fieldError === "name" && error}
      <p id={`${formId}-name-error`} class="note note-error" role="alert">{error}</p>
    {/if}
  </div>

  <fieldset class="col-span-full m-0 border-0 p-0">
    <legend class="stack mb-[0.35rem] p-0">State</legend>
    {#if frozen}
      <p class="muted m-0">Frozen. Thaw it to change the state.</p>
    {:else}
      <div class="flex gap-[0.4rem]">
        {#each states as s (s.value)}
          <label
            class={`tone-${s.tone} grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.state === s.value ? "border-tone-fg bg-tone-bg font-semibold text-tone-fg" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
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
          class={`grid min-h-11 flex-1 cursor-pointer place-items-center rounded-md border font-ui transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${values.caffeine === c.value ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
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

  <div class="col-span-full grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-4">
    <Picker label="Region" options={regionOptions} placeholder="Huila, Sidama…" bind:value={values.region} />
    <Picker label="Producer" options={lists.producers} placeholder="Optional" bind:value={values.producer} />
    <Picker label="Farm or station" options={lists.farms} placeholder="Optional" bind:value={values.farm} />
  </div>

  <div class="col-span-full grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
    <div class="grid content-start gap-1.5">
      <div class="stack">
        <label for={`${formId}-amount`}>Weight (g)</label>
        <input
          id={`${formId}-amount`}
          bind:this={amountInput}
          class="field tabular-nums"
          inputmode="numeric"
          pattern="[0-9]*"
          bind:value={amount}
          aria-invalid={fieldError === "amount" ? "true" : undefined}
          aria-describedby={fieldError === "amount" ? `${formId}-amount-error` : undefined}
          oninput={() => clearFieldError("amount")}
        />
        {#if fieldError === "amount" && error}
          <p id={`${formId}-amount-error`} class="note note-error" role="alert">{error}</p>
        {/if}
      </div>
      <div class="flex flex-wrap gap-1 font-ui">
        {#each [100, 200, 250, 300] as preset (preset)}
          <button
            type="button"
            class={`cursor-pointer rounded border px-2 py-0.5 text-[0.82rem] tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:px-3 ${amount === String(preset) ? "border-ink bg-sunken font-semibold text-ink" : "border-line bg-surface text-muted hover:border-muted hover:text-ink"}`}
            onclick={() => {
              amount = String(preset);
              clearFieldError("amount");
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
            class="cursor-pointer rounded border border-line bg-surface px-2 py-0.5 font-ui text-[0.82rem] text-muted transition-colors motion-reduce:transition-none hover:border-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-3"
            onclick={() => (values.roast_date = today)}
          >
            Today
          </button>
        </div>
      {/if}
    </div>
  </div>

  <div class="stack col-span-full">
    <label for={`${formId}-roast-level`}>Roast level</label>
    <select
      id={`${formId}-roast-level`}
      class="field"
      value={values.roast_level ?? ""}
      onchange={(e) => {
        values.roast_level = (e.currentTarget.value || null) as RoastLevel | null;
        levelFromRoaster = false;
      }}
    >
      <option value="">None (hide rest window)</option>
      {#each ROAST_LEVELS as level (level)}
        <option value={level}>{ROAST_LEVEL_LABEL[level]}</option>
      {/each}
    </select>
    <small class="muted">
      {levelFromRoaster && values.roaster ? `Typical for ${values.roaster}. Sets the rest window.` : "Optional. Sets the rest window."}
    </small>
  </div>

  <div class="col-span-full grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
    <div class="stack content-start">
      <label for={`${formId}-agtron`}>Agtron (ground)</label>
      <input
        id={`${formId}-agtron`}
        bind:this={agtronInput}
        class="field tabular-nums"
        inputmode="numeric"
        pattern="[0-9]*"
        bind:value={agtron}
        placeholder="e.g. 95–107"
        aria-invalid={fieldError === "agtron" ? "true" : undefined}
        aria-describedby={fieldError === "agtron" ? `${formId}-agtron-error` : undefined}
        oninput={() => clearFieldError("agtron")}
      />
      {#if fieldError === "agtron" && error}
        <p id={`${formId}-agtron-error`} class="note note-error" role="alert">{error}</p>
      {:else if agtronLevel && agtronLevel !== values.roast_level}
        <small class="muted flex flex-wrap items-center gap-x-1.5">
          <span>Reads as {ROAST_LEVEL_LABEL[agtronLevel].toLowerCase()}{values.roast_level ? "." : ". A rest window needs a roast level."}</span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-ink underline pointer-coarse:min-h-11 pointer-coarse:px-1"
            onclick={() => {
              values.roast_level = agtronLevel;
              levelFromRoaster = false;
            }}
          >
            Use it
          </button>
        </small>
      {:else}
        <small class="muted">Optional. Ground Agtron (25–135, higher is lighter) nudges the window.</small>
      {/if}
    </div>
    <div class="stack content-start">
      <label for={`${formId}-rest`}>Rest (days)</label>
      <input
        id={`${formId}-rest`}
        bind:this={restInput}
        class="field tabular-nums"
        inputmode="numeric"
        pattern="[0-9]*"
        bind:value={restDays}
        placeholder={roasterRest != null ? `${roasterRest} (roaster)` : "Optional"}
        aria-invalid={fieldError === "rest_days" ? "true" : undefined}
        aria-describedby={fieldError === "rest_days" ? `${formId}-rest-error` : undefined}
        oninput={() => clearFieldError("rest_days")}
      />
      {#if fieldError === "rest_days" && error}
        <p id={`${formId}-rest-error`} class="note note-error" role="alert">{error}</p>
      {:else if restDays.trim() && !values.roast_level}
        <small class="font-medium text-accent">Choose a roast level above to show a rest window for this bag.</small>
      {:else}
        <small class="muted">Only if the bag says something different.</small>
      {/if}
    </div>
  </div>

  <div class="stack col-span-full">
    <label for={`${formId}-url`}>Product URL</label>
    <input
      id={`${formId}-url`}
      bind:this={urlInput}
      class="field"
      type="url"
      bind:value={productUrl}
      placeholder="https://roaster.com/products/..."
      aria-invalid={fieldError === "product_url" ? "true" : undefined}
      aria-describedby={fieldError === "product_url" ? `${formId}-url-error` : undefined}
      oninput={() => clearFieldError("product_url")}
    />
    {#if fieldError === "product_url" && error}
      <p id={`${formId}-url-error`} class="note note-error" role="alert">{error}</p>
    {:else}
      <small class="muted">Optional. Off Roast fetches and caches the product photo from this page.</small>
    {/if}
  </div>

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
    {#if error && !fieldError}<p id={`${formId}-error`} class="note note-error" role="alert">{error}</p>{/if}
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
