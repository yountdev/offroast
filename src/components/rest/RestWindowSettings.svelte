<script lang="ts">
  import FieldStatus from "../FieldStatus.svelte";
  import LiveStatus from "../LiveStatus.svelte";
  import Icon from "../Icon.svelte";
  import { showSettingsValue } from "../../lib/settings-value";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { actions, route } from "../../lib/client";
  import { tick, untrack } from "svelte";
  import { restoreFocus } from "../../lib/focus";
  import { showToast } from "../../lib/toast";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS, type LevelWindow, type RestConfig, type RoastLevel } from "../../shared/rest-window";

  let { initial, defaults }: { initial: RestConfig; defaults: RestConfig } = $props();

  const columns = [
    { key: "ready", label: "Ready" },
    { key: "peak_start", label: "Peak from" },
    { key: "peak_end", label: "Peak to" },
  ] as const;

  type ColumnKey = (typeof columns)[number]["key"];
  type Draft = Record<RoastLevel, Record<ColumnKey, string>>;

  const toDraft = (windows: RestConfig["windows"]): Draft =>
    Object.fromEntries(
      ROAST_LEVELS.map((l) => [
        l,
        { ready: String(windows[l].ready), peak_start: String(windows[l].peak_start), peak_end: String(windows[l].peak_end) },
      ]),
    ) as Draft;

  function parseIntStrict(text: string, max: number): number | null {
    const trimmed = text.trim();
    if (!/^[0-9]+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
  }

  let enabled = $state(untrack(() => initial.enabled));
  let draft = $state<Draft>(untrack(() => toDraft(initial.windows)));
  let savedDraft = $state.raw<Draft>(untrack(() => toDraft(initial.windows)));
  let savedWindows = $state.raw(untrack(() => initial.windows));
  let beforeReset = $state.raw<Draft | null>(null);
  let invalid = $state("");
  let busy = $state(false);
  let toggling = $state(false);
  let error = $state("");
  let toggleError = $state("");
  let saveButton = $state<HTMLButtonElement>();
  let resetButton = $state<HTMLButtonElement>();

  let decaf = $state(untrack(() => String(initial.decaf.start)));
  let savedDecaf = $state(untrack(() => initial.decaf.start));
  let decafStatus = $state<"idle" | "saving" | "saved" | "error">("idle");
  let decafError = $state("");
  let decafTimer: ReturnType<typeof setTimeout> | undefined;

  const defaultDraft = untrack(() => JSON.stringify(toDraft(defaults.windows)));
  const isDefault = $derived(JSON.stringify(draft) === defaultDraft);
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(savedDraft));
  const decafPending = $derived(decafStatus === "saving" || decaf.trim() !== String(savedDecaf));

  $effect(() => {
    const cleanup = guardUnsavedChanges(() => enabled && (dirty || decafPending));
    return () => {
      cleanup();
      clearTimeout(decafTimer);
    };
  });

  async function toggle() {
    if (toggling) return;
    const next = !enabled;
    toggling = true;
    toggleError = "";
    try {
      const { error: err } = await actions.settings.setRestEnabled({ enabled: next });
      if (err) {
        toggleError = err.message;
        return;
      }
      enabled = next;
      showSettingsValue("rest", next);
    } catch (err) {
      toggleError = err instanceof Error ? err.message : "Couldn’t update rest windows.";
    } finally {
      toggling = false;
    }
  }

  async function commitDecaf() {
    if (decafStatus === "saving") return;
    const value = parseIntStrict(decaf, 90);
    if (value === null) {
      decafStatus = "error";
      decafError = "Enter a whole percentage from 0 to 90.";
      return;
    }
    decaf = String(value);
    if (value === savedDecaf) {
      if (decafStatus !== "saved") decafStatus = "idle";
      decafError = "";
      return;
    }
    clearTimeout(decafTimer);
    decafStatus = "saving";
    decafError = "";
    try {
      const { error: err } = await actions.settings.updateRest({ windows: savedWindows, decaf: { start: value } });
      if (err) throw new Error(err.message);
    } catch (err) {
      decafStatus = "error";
      decafError = err instanceof Error ? err.message : "Couldn’t save.";
      return;
    }
    savedDecaf = value;
    decafStatus = "saved";
    decafTimer = setTimeout(() => {
      if (decafStatus === "saved") decafStatus = "idle";
    }, 2000);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !dirty) return;
    error = "";
    invalid = "";
    const form = e.currentTarget as HTMLFormElement;
    async function fail(name: string, message: string) {
      invalid = name;
      error = message;
      await tick();
      (form.elements.namedItem(name) as HTMLInputElement | null)?.focus();
    }

    const parsed = {} as Record<RoastLevel, LevelWindow>;
    for (const level of ROAST_LEVELS) {
      const row = draft[level];
      const label = ROAST_LEVEL_LABEL[level];
      const values = {} as LevelWindow;
      for (const { key, label: field } of columns) {
        const value = parseIntStrict(row[key], 730);
        const name = `${level}-${key}`;
        if (value === null) return fail(name, `${label} ${field.toLowerCase()} needs a whole number of days from 0 to 730.`);
        values[key] = value;
        if (key === "peak_start" && value < values.ready) {
          return fail(name, `${label} peak must start on or after day ${values.ready}, when the coffee is ready.`);
        }
        if (key === "peak_end" && value < values.peak_start) {
          return fail(name, `${label} peak must end on or after day ${values.peak_start}, when it starts.`);
        }
      }
      parsed[level] = values;
    }

    busy = true;
    try {
      const { error: err } = await actions.settings.updateRest({ windows: parsed, decaf: { start: savedDecaf } });
      if (err) {
        error = err.message;
      } else {
        savedWindows = parsed;
        draft = toDraft(parsed);
        savedDraft = toDraft(parsed);
        beforeReset = null;
        showToast("Rest windows saved.");
      }
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn’t save rest windows.";
    } finally {
      busy = false;
    }
  }

  function reset() {
    if (busy || isDefault) return;
    beforeReset ??= $state.snapshot(draft);
    draft = toDraft(defaults.windows);
    invalid = error = "";
  }

  function cancelReset() {
    if (busy) return;
    if (beforeReset) draft = structuredClone(beforeReset);
    beforeReset = null;
    invalid = error = "";
    void restoreFocus(() => resetButton);
  }

  function discard() {
    if (busy) return;
    draft = structuredClone(savedDraft);
    beforeReset = null;
    invalid = error = "";
    void restoreFocus(() => saveButton);
  }
</script>

<section id="rest" class="settings-section">
  <h2>Rest windows</h2>
  <p class="settings-intro">
    When each roast level is ready, at its best, and starting to fade.
  </p>
  {#if !enabled}
    <div class="mb-4 flex gap-3 rounded-md border-2 border-accent/60 bg-accent/8 px-4 py-4 font-ui text-ink sm:px-5">
      <span class="mt-0.5 text-accent"><Icon name="hourglass" size={22} /></span>
      <div>
        <p class="m-0 text-panel font-semibold">Rest windows are rough estimates, not a measure of your coffee.</p>
        <p class="mt-1.5 mb-0 max-w-[62ch] text-ui text-pretty">
          They come from roast level and roaster guidance, so a bag can taste great before Ready or after Peak. The only way to know when a coffee is at its best is to taste it. Rest windows are off by default, and you can turn them on below.
        </p>
      </div>
    </div>
  {/if}
  <div class="settings-panel">
    <div class="settings-row">
      <div class="settings-row-text">
        <span id="rest-toggle-label" class="settings-row-title">Use rest windows</span>
        <span id="rest-toggle-hint" class="settings-row-hint">
          {#if enabled}
            Applies on every device. Turning it off hides Ready, Peak and rest timelines everywhere and ignores roaster minimums and bag rest days, though they stay saved.
          {:else}
            Off on every device. Bags show no Ready, Peak or rest timeline, and roaster minimums and bag rest days are ignored until you turn it back on.
          {/if}
        </span>
      </div>
      <div class="settings-row-control">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="rest-toggle-label"
          aria-describedby={toggleError ? "rest-toggle-hint rest-toggle-error" : "rest-toggle-hint"}
          aria-disabled={toggling || undefined}
          class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-progress aria-disabled:opacity-60 ${enabled ? "before:bg-accent" : "before:bg-switch-off"}`}
          onclick={toggle}
        >
          <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface transition-transform duration-150 motion-reduce:transition-none ${enabled ? "translate-x-5" : ""}`}></span>
        </button>
      </div>
      <LiveStatus
        id="rest-toggle-error"
        message={toggleError}
        politeness="alert"
        visibility="visible"
        class="note note-error block w-full empty:hidden"
      />
    </div>
    {#if enabled}
      <div class="settings-row">
        <label class="settings-row-text" for="decaf-start">
          <span class="settings-row-title">Decaf rests sooner</span>
          <span class="settings-row-hint">Decaf reaches Ready and Peak this much sooner.</span>
        </label>
        <div class="settings-row-control">
          <div class="relative">
            <input
              id="decaf-start"
              class="field w-20 text-right tabular-nums"
              type="text"
              inputmode="numeric"
              pattern="[0-9]*"
              data-shortcut-safe
              aria-invalid={decafStatus === "error"}
              aria-describedby={decafStatus === "error" ? "decaf-error" : undefined}
              readonly={decafStatus === "saving"}
              bind:value={decaf}
              oninput={() => {
                if (decafStatus !== "saving") decafStatus = "idle";
              }}
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitDecaf();
                }
              }}
              onchange={commitDecaf}
            />
            <FieldStatus status={decafStatus} />
          </div>
          <span class="settings-unit">%</span>
        </div>
        <LiveStatus
          id="decaf-error"
          message={decafStatus === "error" ? decafError : ""}
          politeness="alert"
          visibility="visible"
          class="note note-error block w-full empty:hidden"
        />
      </div>
    {/if}
  </div>
</section>

{#if enabled}
  <section id="rest-levels" class="settings-section">
    <h2>Ready and peak by roast level</h2>
    <p class="settings-intro">Days rested, not counting frozen days. A bag’s own rest days or its <a href={route("/settings/roasters")}>roaster’s minimum</a> replace Ready.</p>
    <form
      class="settings-panel"
      data-shortcut-safe
      novalidate
      onsubmit={save}
      oninput={() => {
        invalid = error = "";
        beforeReset = null;
      }}
    >
      <div class="px-4 pt-2 sm:px-5">
        <div aria-hidden="true" class="grid grid-cols-3 gap-2 py-2 text-label text-muted sm:grid-cols-[minmax(0,1fr)_repeat(3,5.5rem)]">
          <span class="hidden sm:block">Level</span>
          {#each columns as c (c.key)}<span class="text-right">{c.label}</span>{/each}
        </div>
        {#each ROAST_LEVELS as level (level)}
          <div class="grid grid-cols-3 items-center gap-x-2 gap-y-1 border-t border-line pt-2 pb-2.5 sm:grid-cols-[minmax(0,1fr)_repeat(3,5.5rem)] sm:gap-y-2 sm:py-1.5">
            <span class="col-span-full truncate text-base sm:col-span-1">{ROAST_LEVEL_LABEL[level]}</span>
            {#each columns as c (c.key)}
              {const name = $derived(`${level}-${c.key}`)}
              <input
                class="field field-small w-full min-w-0 px-2 text-right text-base tabular-nums"
                type="text"
                {name}
                required
                inputmode="numeric"
                pattern="[0-9]*"
                aria-label={`${ROAST_LEVEL_LABEL[level]} ${c.label.toLowerCase()} (days)`}
                aria-invalid={invalid === name}
                aria-describedby={invalid === name ? `${level}-rest-error` : undefined}
                bind:value={draft[level][c.key]}
              />
            {/each}
            <LiveStatus
              id={`${level}-rest-error`}
              message={invalid.startsWith(`${level}-`) ? error : ""}
              politeness="alert"
              visibility="visible"
              class="note note-error col-span-full block pb-1 empty:hidden"
            />
          </div>
        {/each}
      </div>
      <div class="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
        <button bind:this={saveButton} class="btn" aria-disabled={busy || !dirty || undefined}>{busy ? "Saving…" : "Save"}</button>
        {#if beforeReset}
          <button class="btn btn-quiet" type="button" aria-disabled={busy || undefined} onclick={cancelReset}>Cancel reset</button>
        {:else if dirty}
          <button class="btn btn-quiet" type="button" aria-disabled={busy || undefined} onclick={discard}>Discard changes</button>
        {/if}
        <span class="ml-auto flex items-center gap-3">
          <LiveStatus visibility="visible" class="text-micro text-muted" message={beforeReset ? "Defaults loaded. Save to apply." : ""} />
          <button bind:this={resetButton} class="btn btn-quiet" type="button" aria-disabled={busy || isDefault || undefined} onclick={reset}>Reset to defaults</button>
        </span>
      </div>
      <LiveStatus
        id="rest-error"
        message={error && !invalid.includes("-") ? error : ""}
        politeness="alert"
        visibility="visible"
        class="note note-error block px-5 pb-3 empty:hidden"
      />
    </form>
  </section>
{/if}
