<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { ROAST_LEVEL_LABEL, ROAST_LEVELS, validWindow, type RestConfig } from "../../shared/rest-window";

  let { initial, defaults }: { initial: RestConfig; defaults: RestConfig } = $props();

  let config = $state<RestConfig>(untrack(() => JSON.parse(JSON.stringify(initial))));
  let busy = $state(false);
  let error = $state("");

  const columns = [
    { key: "ready", label: "Ready" },
    { key: "peak_start", label: "Peak from" },
    { key: "peak_end", label: "Peak to" },
    { key: "stale", label: "Stale" },
  ] as const;

  const isDefault = $derived(JSON.stringify(config) === JSON.stringify(defaults));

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
    config = JSON.parse(JSON.stringify(data));
    showToast("Rest windows reset.");
  }
</script>

<form class="grid gap-4" onsubmit={save}>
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
