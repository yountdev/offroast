<script lang="ts">
  import RoasterRestList from "./RoasterRestList.svelte";
  import type { RoasterOption } from "../../lib/db/options";
  import { actions } from "astro:actions";
  import { tick, untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS, type LevelWindow, type RestConfig, type RoastLevel } from "../../shared/rest-window";

  let { initial, defaults, roasters }: { initial: RestConfig; defaults: RestConfig; roasters: RoasterOption[] } = $props();

  const columns = [
    { key: "ready", label: "Ready" },
    { key: "peak_start", label: "Peak from" },
    { key: "peak_end", label: "Peak to" },
    { key: "stale", label: "Stale" },
  ] as const;

  type ColumnKey = (typeof columns)[number]["key"];
  interface Draft {
    windows: Record<RoastLevel, Record<ColumnKey, string>>;
    decaf: { start: string; stale: string };
  }

  function toDraft(cfg: Pick<RestConfig, "windows" | "decaf">): Draft {
    return {
      windows: Object.fromEntries(
        ROAST_LEVELS.map((l) => [
          l,
          {
            ready: String(cfg.windows[l].ready),
            peak_start: String(cfg.windows[l].peak_start),
            peak_end: String(cfg.windows[l].peak_end),
            stale: String(cfg.windows[l].stale),
          },
        ]),
      ) as Draft["windows"],
      decaf: { start: String(cfg.decaf.start), stale: String(cfg.decaf.stale) },
    };
  }

  function parseIntStrict(text: string, max: number): number | null {
    const trimmed = text.trim();
    if (!/^[0-9]+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
  }

  let enabled = $state(untrack(() => initial.enabled));
  let draft = $state<Draft>(untrack(() => toDraft(initial)));
  let savedDraft = $state.raw<Draft>(untrack(() => toDraft(initial)));
  let beforeReset = $state.raw<Draft | null>(null);
  let showMatrix = $state(false);
  let invalid = $state("");
  let busy = $state(false);
  let toggling = $state(false);
  let error = $state("");
  let toggleError = $state("");

  const defaultDraft = untrack(() => JSON.stringify(toDraft(defaults)));
  const isDefault = $derived(JSON.stringify(draft) === defaultDraft);
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(savedDraft));

  $effect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!enabled || !dirty) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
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
      document.querySelector("[data-rest-roasters-link]")?.toggleAttribute("hidden", !next);
      showToast(next ? "Rest windows on." : "Rest windows off.");
    } catch (err) {
      toggleError = err instanceof Error ? err.message : "Couldn’t update rest windows.";
    } finally {
      toggling = false;
    }
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    invalid = "";
    const form = e.currentTarget as HTMLFormElement;
    async function fail(name: string, message: string) {
      showMatrix = true;
      invalid = name;
      error = message;
      await tick();
      const input = form.elements.namedItem(name) as HTMLInputElement | null;
      input?.focus();
    }

    const parsedWindows = {} as Record<RoastLevel, LevelWindow>;
    for (const level of ROAST_LEVELS) {
      const row = draft.windows[level];
      const label = ROAST_LEVEL_LABEL[level];
      const values = {} as LevelWindow;
      for (const { key, label: field } of columns) {
        const value = parseIntStrict(row[key], 730);
        const name = `${level}-${key}`;
        if (value === null) {
          return fail(name, `${label} ${field.toLowerCase()} needs a whole number of days from 0 to 730.`);
        }
        values[key] = value;
        if (key === "peak_start" && value < values.ready) {
          return fail(name, `${label} peak must start on or after day ${values.ready}, when the coffee is ready.`);
        }
        if (key === "peak_end" && value < values.peak_start) {
          return fail(name, `${label} peak must end on or after day ${values.peak_start}, when it starts.`);
        }
        if (key === "stale" && value <= values.peak_end) {
          return fail(name, `${label} must go stale after day ${values.peak_end}, when peak ends.`);
        }
      }
      parsedWindows[level] = values;
    }

    const parsedDecaf = { start: 0, stale: 0 };
    for (const key of ["start", "stale"] as const) {
      const value = parseIntStrict(draft.decaf[key], 90);
      if (value === null) {
        return fail(key, "Enter a whole percentage from 0 to 90.");
      }
      parsedDecaf[key] = value;
    }

    const nextConfig: RestConfig = { enabled, windows: parsedWindows, decaf: parsedDecaf };
    busy = true;
    try {
      const { error: err } = await actions.settings.updateRest(nextConfig);
      if (err) {
        error = err.message;
      } else {
        const canonical = toDraft(nextConfig);
        draft = canonical;
        savedDraft = structuredClone(canonical);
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
    beforeReset ??= $state.snapshot(draft);
    draft = toDraft(defaults);
    showMatrix = true;
    invalid = error = "";
  }

  function cancelReset() {
    if (beforeReset) draft = structuredClone(beforeReset);
    beforeReset = null;
    invalid = error = "";
  }

  function discard() {
    draft = structuredClone(savedDraft);
    beforeReset = null;
    invalid = error = "";
  }
</script>

<section id="rest" class="mb-10 max-w-xl scroll-mt-6 border-t border-line pt-8">
  <h2 class="mb-2 text-xl">Rest windows</h2>
  <p class="muted mt-0 mb-4">Days rested for each roast level.</p>
  <div class="mb-4 flex items-center justify-between gap-4 font-ui">
    <span class="grid gap-0.5">
      <span id="rest-toggle-label">Enable rest windows</span>
      <small class="muted">Turn off rest windows everywhere. The Rest windows switch on Queue, Board and History only hides them in this browser.</small>
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-labelledby="rest-toggle-label"
      disabled={toggling}
      class={`relative h-11 w-11 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:top-2.5 before:h-6 before:rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress disabled:opacity-60 ${enabled ? "before:bg-accent" : "before:bg-switch-off"}`}
      onclick={toggle}
    >
      <span class={`absolute top-3 left-0.5 size-5 rounded-full bg-surface transition-transform duration-150 motion-reduce:transition-none ${enabled ? "translate-x-5" : ""}`}></span>
    </button>
  </div>

  {#if toggleError}<p class="note note-error mb-4" role="alert">{toggleError}</p>{/if}

  <details class="rounded-md border border-line bg-surface" class:hidden={!enabled} bind:open={showMatrix}>
    <summary class="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-ui text-[0.9rem] text-ink hover:bg-sunken/50 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
      <span class="font-medium">Roast level windows &amp; decaf timing</span>
      <span class="flex items-center gap-2 text-[0.82rem] text-muted">
        <span>{isDefault ? "Defaults" : "Customized"}{dirty ? " · Unsaved" : ""}</span>
        <span aria-hidden="true">{showMatrix ? "▴" : "▾"}</span>
      </span>
    </summary>

    <form
      class="grid gap-4 border-t border-line px-4 py-4"
      novalidate
      onsubmit={save}
      oninput={() => {
        invalid = error = "";
        beforeReset = null;
      }}
    >
      <div class="font-ui text-[0.9rem]">
        <div aria-hidden="true" class="hidden gap-2 pb-1 text-[0.82rem] text-muted sm:grid sm:grid-cols-[8rem_repeat(4,1fr)]">
          <span>Level</span>
          {#each columns as c (c.key)}<span>{c.label}</span>{/each}
        </div>
        {#each ROAST_LEVELS as level (level)}
          <div class="grid grid-cols-4 items-center gap-2 border-t border-line py-3 max-[350px]:grid-cols-2 sm:grid-cols-[8rem_repeat(4,1fr)] sm:py-1.5">
            <span class="col-span-full text-[0.85rem] font-semibold sm:col-span-1 sm:font-normal">{ROAST_LEVEL_LABEL[level]}</span>
            {#each columns as c (c.key)}
              {@const name = `${level}-${c.key}`}
              <label class="grid min-w-0 gap-1 self-end">
                <span class="text-[0.82rem] text-muted sm:hidden">{c.label}</span>
                <input
                  class="field w-full min-w-0 px-2 py-1 text-right tabular-nums"
                  type="text"
                  {name}
                  required
                  inputmode="numeric"
                  pattern="[0-9]*"
                  aria-label={`${ROAST_LEVEL_LABEL[level]} ${c.label.toLowerCase()} (days)`}
                  aria-invalid={invalid === name}
                  aria-describedby={invalid === name ? "rest-error" : undefined}
                  bind:value={draft.windows[level][c.key]}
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

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="stack">
          <span>Decaf ready &amp; peak sooner (%)</span>
          <input class="field max-w-28 text-right tabular-nums" type="text" inputmode="numeric" pattern="[0-9]*" required name="start" aria-invalid={invalid === "start"} aria-describedby={invalid === "start" ? "rest-error" : undefined} bind:value={draft.decaf.start} />
        </label>
        <label class="stack">
          <span>Decaf stale sooner (%)</span>
          <input class="field max-w-28 text-right tabular-nums" type="text" inputmode="numeric" pattern="[0-9]*" required name="stale" aria-invalid={invalid === "stale"} aria-describedby={invalid === "stale" ? "rest-error" : undefined} bind:value={draft.decaf.stale} />
        </label>
      </div>
      <small class="muted -mt-2">Shortens ready and peak milestones, or the stale day, for decaf bags.</small>

      {#if error && !invalid.includes("-")}<p id="rest-error" class="note note-error" role="alert">{error}</p>{/if}
      {#if beforeReset}<small role="status">Defaults loaded. Save to apply these changes.</small>{/if}
      <div class="flex flex-wrap gap-2">
        <button class="btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        {#if beforeReset}
          <button class="btn btn-quiet" type="button" disabled={busy} onclick={cancelReset}>Cancel reset</button>
        {:else if dirty}
          <button class="btn btn-quiet" type="button" disabled={busy} onclick={discard}>Discard changes</button>
        {/if}
        <button class="btn btn-quiet" type="button" disabled={busy || isDefault} onclick={reset}>Reset to defaults</button>
      </div>
    </form>
  </details>
</section>

<section id="rest-roasters" hidden={!enabled} class="mb-10 max-w-4xl scroll-mt-6 border-t border-line pt-8">
  <h2 class="mb-2 text-xl">Rest by roaster</h2>
  <p class="muted mt-0 mb-4 max-w-xl">
    Each roaster’s minimum replaces the roast level’s ready day. Leave it blank to use the level. Press Enter or leave a field to save.
  </p>
  <RoasterRestList {roasters} {enabled} />
</section>
