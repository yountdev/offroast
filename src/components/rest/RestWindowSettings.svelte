<script lang="ts">
  import RoasterRestList from "./RoasterRestList.svelte";
  import type { RoasterOption } from "../../lib/db/options";
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS, type RestConfig } from "../../shared/rest-window";

  let { initial, defaults, roasters }: { initial: RestConfig; defaults: RestConfig; roasters: RoasterOption[] } = $props();

  let config = $state<RestConfig>(untrack(() => $state.snapshot(initial)));
  let beforeReset = $state.raw<RestConfig | null>(null);
  let invalid = $state("");
  let busy = $state(false);
  let error = $state("");

  const columns = [
    { key: "ready", label: "Ready" },
    { key: "peak_start", label: "Peak from" },
    { key: "peak_end", label: "Peak to" },
    { key: "stale", label: "Stale" },
  ] as const;

  const isDefault = $derived(
    JSON.stringify({ windows: config.windows, decaf: config.decaf }) === JSON.stringify({ windows: defaults.windows, decaf: defaults.decaf }),
  );

  async function toggle() {
    const enabled = !config.enabled;
    invalid = "";
    error = "";
    const { error: err } = await actions.settings.setRestEnabled({ enabled });
    if (err) return void (error = err.message);
    config.enabled = enabled;
    showToast(enabled ? "Rest windows on." : "Rest windows off.");
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    invalid = "";
    const form = e.currentTarget as HTMLFormElement;
    function fail(name: string, message: string) {
      invalid = name;
      error = message;
      const input = form.elements.namedItem(name) as HTMLInputElement;
      input.focus();
    }
    for (const level of ROAST_LEVELS) {
      const row = config.windows[level];
      const label = ROAST_LEVEL_LABEL[level];
      for (const { key, label: field } of columns) {
        const value = row[key];
        const name = `${level}-${key}`;
        if (!Number.isInteger(value) || value < 0 || value > 730) {
          return fail(name, `${label} ${field.toLowerCase()} needs a whole number of days from 0 to 730.`);
        }
        if (key === "peak_start" && value < row.ready) {
          return fail(name, `${label} peak must start on or after day ${row.ready}, when the coffee is ready.`);
        }
        if (key === "peak_end" && value < row.peak_start) {
          return fail(name, `${label} peak must end on or after day ${row.peak_start}, when it starts.`);
        }
        if (key === "stale" && value <= row.peak_end) {
          return fail(name, `${label} must go stale after day ${row.peak_end}, when peak ends.`);
        }
      }
    }
    for (const key of ["start", "stale"] as const) {
      const value = config.decaf[key];
      if (!Number.isInteger(value) || value < 0 || value > 90) {
        return fail(key, "Enter a whole percentage from 0 to 90.");
      }
    }
    busy = true;
    const { error: err } = await actions.settings.updateRest($state.snapshot(config));
    busy = false;
    if (err) error = err.message;
    else {
      beforeReset = null;
      showToast("Rest windows saved.");
    }
  }

  function reset() {
    beforeReset ??= $state.snapshot(config);
    config = { ...$state.snapshot(defaults), enabled: config.enabled };
    invalid = error = "";
  }

  function cancelReset() {
    if (beforeReset) config = { ...beforeReset, enabled: config.enabled };
    beforeReset = null;
    invalid = error = "";
  }
</script>

<section id="rest" class="mb-10 max-w-xl scroll-mt-6">
  <h2 class="mb-2 text-xl">Rest windows</h2>
  <p class="muted mt-0 mb-4">Days rested for each roast level.</p>
  <div class="mb-4 flex items-center justify-between gap-4 font-ui">
    <span class="grid gap-0.5">
      <span id="rest-toggle-label">Use rest windows</span>
      <small class="muted">Turn off rest windows everywhere. The Rest timeline switch on Queue, Board and History only hides list timelines in this browser.</small>
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={config.enabled}
      aria-labelledby="rest-toggle-label"
      class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${config.enabled ? "before:bg-accent" : "before:bg-line"}`}
      onclick={toggle}
    >
      <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface shadow transition-transform duration-150 motion-reduce:transition-none ${config.enabled ? "translate-x-5" : ""}`}></span>
    </button>
  </div>

  {#if error && !config.enabled}<p class="note note-error" role="alert">{error}</p>{/if}

  <form class="grid gap-4" class:hidden={!config.enabled} novalidate onsubmit={save} oninput={() => { invalid = error = ""; }}>
    <div class="font-ui text-[0.9rem]">
      <div aria-hidden="true" class="hidden gap-2 pb-1 text-[0.8rem] text-muted sm:grid sm:grid-cols-[8rem_repeat(4,1fr)]">
        <span>Level</span>
        {#each columns as c (c.key)}<span>{c.label}</span>{/each}
      </div>
      {#each ROAST_LEVELS as level (level)}
        <div class="grid grid-cols-4 items-center gap-2 border-t border-line py-3 max-[350px]:grid-cols-2 sm:grid-cols-[8rem_repeat(4,1fr)] sm:py-1.5">
          <span class="col-span-full text-[0.85rem] font-semibold sm:col-span-1 sm:font-normal">{ROAST_LEVEL_LABEL[level]}</span>
          {#each columns as c (c.key)}
            {@const name = `${level}-${c.key}`}
            <label class="grid min-w-0 gap-1 self-end">
              <span class="text-[0.8rem] text-muted sm:hidden">{c.label}</span>
              <input
                class="field w-full min-w-0 px-1.5 py-1 tabular-nums"
                type="number"
                {name}
                required
                min="0"
                max="730"
                step="1"
                inputmode="numeric"
                aria-label={`${ROAST_LEVEL_LABEL[level]} ${c.label.toLowerCase()} (days)`}
                aria-invalid={invalid === name}
                aria-describedby={invalid === name ? "rest-error" : undefined}
                bind:value={config.windows[level][c.key]}
              />
            </label>
          {/each}
          {#if invalid.startsWith(level + "-") && error}
            <p id="rest-error" class="note note-error col-span-full" role="alert">{error}</p>
          {/if}
        </div>
      {/each}
    </div>
    <small class="muted -mt-2">Days rested. Frozen days don't count. A roaster's or bag's own rest replaces Ready and stretches the rest of the window to match.</small>

    <div class="grid grid-cols-2 gap-3">
      <label class="stack">
        <span>Decaf ready sooner (%)</span>
        <input class="field max-w-28" type="number" min="0" max="90" step="1" inputmode="numeric" required name="start" aria-invalid={invalid === "start"} aria-describedby={invalid === "start" ? "rest-error" : undefined} bind:value={config.decaf.start} />
      </label>
      <label class="stack">
        <span>Decaf stale sooner (%)</span>
        <input class="field max-w-28" type="number" min="0" max="90" step="1" inputmode="numeric" required name="stale" aria-invalid={invalid === "stale"} aria-describedby={invalid === "stale" ? "rest-error" : undefined} bind:value={config.decaf.stale} />
      </label>
    </div>

    {#if error && !invalid.includes("-")}<p id="rest-error" class="note note-error" role="alert">{error}</p>{/if}
    {#if beforeReset}<small role="status">Defaults loaded. Save to apply these changes.</small>{/if}
    <div class="flex flex-wrap gap-2">
      <button class="btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      {#if beforeReset}
        <button class="btn btn-quiet" type="button" disabled={busy} onclick={cancelReset}>Cancel reset</button>
      {/if}
      <button class="btn btn-quiet" type="button" disabled={busy || isDefault} onclick={reset}>Reset to defaults</button>
    </div>
  </form>
</section>

<section id="rest-roasters" hidden={!config.enabled} class="mb-10 max-w-4xl scroll-mt-6">
  <h2 class="mb-2 text-xl">Rest by roaster</h2>
  <p class="muted mt-0 mb-4 max-w-xl">
    Each roaster’s minimum replaces the roast level’s ready day. Leave it blank to use the level. Changes save when you leave each field.
  </p>
  <RoasterRestList {roasters} />
</section>
