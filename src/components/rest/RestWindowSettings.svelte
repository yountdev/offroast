<script lang="ts">
  import RoasterRestList from "./RoasterRestList.svelte";
  import type { RoasterOption } from "../../lib/db/options";
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS, validWindow, type RestConfig } from "../../shared/rest-window";

  let { initial, defaults, roasters }: { initial: RestConfig; defaults: RestConfig; roasters: RoasterOption[] } = $props();

  let config = $state<RestConfig>(untrack(() => JSON.parse(JSON.stringify(initial))));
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
    error = "";
    const { error: err } = await actions.settings.setRestEnabled({ enabled });
    if (err) return void (error = err.message);
    config.enabled = enabled;
    showToast(enabled ? "Rest windows on." : "Rest windows off.");
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    const bad = ROAST_LEVELS.find((l) => !validWindow(config.windows[l]));
    if (bad) return void (error = `${ROAST_LEVEL_LABEL[bad]} needs whole days with ready ≤ peak from ≤ peak to < stale.`);
    const { start, stale } = config.decaf;
    if (![start, stale].every((n) => Number.isInteger(n) && n >= 0 && n <= 90)) {
      return void (error = "Decaf shifts need to be whole percentages from 0 to 90.");
    }
    busy = true;
    const { error: err } = await actions.settings.updateRest($state.snapshot(config));
    busy = false;
    if (err) error = err.message;
    else showToast("Rest windows saved.");
  }

  async function reset() {
    busy = true;
    error = "";
    const { data, error: err } = await actions.settings.resetRest();
    busy = false;
    if (err) return void (error = err.message);
    config = { ...JSON.parse(JSON.stringify(data)), enabled: config.enabled };
    showToast("Rest windows reset.");
  }
</script>

<section id="rest" class="mb-10 max-w-xl scroll-mt-6">
  <h2 class="mb-2 text-xl">Rest windows</h2>
  <p class="muted mt-0 mb-4">Days rested for each roast level.</p>
  <div class="mb-4 flex items-center justify-between gap-4 font-ui">
    <span class="grid gap-0.5">
      <span id="rest-toggle-label">Use rest windows</span>
      <small class="muted">Turns the whole feature off, including the Rest timeline switch on the Queue, Board and History. That switch only hides the timeline in this browser.</small>
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={config.enabled}
      aria-labelledby="rest-toggle-label"
      class={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full border-0 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${config.enabled ? "bg-accent" : "bg-line"}`}
      onclick={toggle}
    >
      <span class={`absolute top-0.5 left-0.5 size-5 rounded-full bg-surface shadow transition-transform duration-150 motion-reduce:transition-none ${config.enabled ? "translate-x-5" : ""}`}></span>
    </button>
  </div>

  {#if error && !config.enabled}<p class="note note-error" role="alert">{error}</p>{/if}

  <form class="grid gap-4" class:hidden={!config.enabled} onsubmit={save}>
    <div class="overflow-x-auto">
      <table class="w-full table-fixed border-collapse font-ui text-[0.9rem]">
        <thead>
          <tr class="text-left text-muted">
            <th class="w-[6.5rem] py-1 pr-2 font-normal sm:w-32">Level</th>
            {#each columns as c (c.key)}<th class="px-1 py-1 text-[0.8rem] font-normal">{c.label}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each ROAST_LEVELS as level (level)}
            <tr class="border-t border-line">
              <th scope="row" class="py-1.5 pr-2 text-left font-normal text-[0.85rem] leading-tight">{ROAST_LEVEL_LABEL[level]}</th>
              {#each columns as c (c.key)}
                <td class="px-1 py-1.5">
                  <input
                    class="field w-full min-w-0 px-1.5 py-1 tabular-nums"
                    type="number"
                    min="0"
                    max="730"
                    step="1"
                    inputmode="numeric"
                    aria-label={`${ROAST_LEVEL_LABEL[level]} ${c.label.toLowerCase()} (days)`}
                    bind:value={config.windows[level][c.key]}
                  />
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <small class="muted -mt-2">Days rested. Frozen days don't count. A roaster's or bag's own rest replaces Ready and stretches the rest of the window to match.</small>

    <div class="grid grid-cols-2 gap-3">
      <label class="stack">
        <span>Decaf ready sooner (%)</span>
        <input class="field max-w-28" type="number" min="0" max="90" step="1" inputmode="numeric" bind:value={config.decaf.start} />
      </label>
      <label class="stack">
        <span>Decaf stale sooner (%)</span>
        <input class="field max-w-28" type="number" min="0" max="90" step="1" inputmode="numeric" bind:value={config.decaf.stale} />
      </label>
    </div>

    {#if error}<p class="note note-error" role="alert">{error}</p>{/if}
    <div class="flex flex-wrap gap-2">
      <button class="btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button class="btn btn-quiet" type="button" disabled={busy || isDefault} onclick={reset}>Reset to defaults</button>
    </div>
  </form>
</section>

<section id="rest-roasters" hidden={!config.enabled} class="mb-10 max-w-4xl scroll-mt-6">
  <h2 class="mb-2 text-xl">Rest by roaster</h2>
  <p class="muted mt-0 mb-4 max-w-xl">
    The minimum rest each roaster recommends. It replaces the roast level's ready day for their bags. Leave blank to use the level.
  </p>
  <RoasterRestList {roasters} />
</section>
