<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";

  interface Roaster {
    id: number;
    name: string;
    rest_min_days: number | null;
  }

  let { roasters }: { roasters: Roaster[] } = $props();

  let values = $state<Record<number, string>>(
    untrack(() => Object.fromEntries(roasters.map((r) => [r.id, r.rest_min_days == null ? "" : String(r.rest_min_days)]))),
  );
  let saved = $state<Record<number, string>>(untrack(() => ({ ...values })));
  let error = $state("");

  async function commit(roaster: Roaster) {
    const text = values[roaster.id].trim();
    if (text === saved[roaster.id]) return;
    const days = text === "" ? null : Number(text);
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365)) {
      error = `${roaster.name}: rest needs to be a whole number of days, up to 365.`;
      return;
    }
    error = "";
    const { error: err } = await actions.settings.setRoasterRest({ id: roaster.id, rest_min_days: days });
    if (err) return void (error = err.message);
    saved[roaster.id] = text;
    showToast(days === null ? `Cleared ${roaster.name}'s rest.` : `${roaster.name} rests ${days} days.`);
  }
</script>

<div class="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-x-6 gap-y-1.5">
  {#each roasters as roaster (roaster.id)}
    <label class="flex items-center justify-between gap-3 border-b border-line py-1.5 font-ui text-[0.92rem]">
      <span class="truncate">{roaster.name}</span>
      <span class="flex items-center gap-1.5 text-muted">
        <input
          class="field w-16 px-2 py-1 text-right tabular-nums"
          inputmode="numeric"
          pattern="[0-9]*"
          placeholder="–"
          aria-label={`${roaster.name} minimum rest (days)`}
          bind:value={values[roaster.id]}
          onchange={() => commit(roaster)}
        />
        days
      </span>
    </label>
  {/each}
</div>
{#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
