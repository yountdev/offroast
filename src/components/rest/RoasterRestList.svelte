<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";

  interface Roaster {
    id: number;
    name: string;
    rest_min_days: number | null;
  }

  interface Row {
    id: number;
    name: string;
    value: string;
    saved: string;
    status: "idle" | "saving" | "invalid" | "failed";
  }

  let { roasters }: { roasters: Roaster[] } = $props();

  const rows = $state<Row[]>(untrack(() => roasters.map(({ id, name, rest_min_days }) => {
    const saved = rest_min_days?.toString() ?? "";
    return { id, name, value: saved, saved, status: "idle" as const };
  })));

  function revert(row: Row) {
    row.value = row.saved;
    row.status = "idle";
  }

  async function commit(row: Row) {
    if (row.status === "saving") return;
    const text = row.value.trim();
    if (!/^[0-9]*$/.test(text) || Number(text) > 365) {
      row.status = "invalid";
      return;
    }
    const days = text === "" ? null : Number(text);
    row.value = days?.toString() ?? "";
    if (row.value === row.saved) return revert(row);

    row.status = "saving";
    try {
      const { error } = await actions.settings.setRoasterRest({ id: row.id, rest_min_days: days });
      if (error) throw error;
    } catch {
      row.status = "failed";
      return;
    }
    row.saved = row.value;
    row.status = "idle";
    showToast(days === null ? `Cleared ${row.name}'s rest.` : `${row.name} rests ${days} days.`);
  }
</script>

<div class="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] items-start gap-x-6 gap-y-1.5">
  {#each rows as row (row.id)}
    {@const saving = row.status === "saving"}
    {@const error = row.status === "invalid" || row.status === "failed"}
    <div class="border-b border-line py-1.5 font-ui text-[0.92rem]">
      <label class="flex items-center justify-between gap-3">
        <span class="truncate">{row.name}</span>
        <span class="flex items-center gap-1.5 text-muted">
          <input
            class="field w-16 px-2 py-1 text-right tabular-nums"
            inputmode="numeric"
            pattern="[0-9]*"
            placeholder="–"
            aria-label={`${row.name} minimum rest (days)`}
            aria-invalid={row.status === "invalid"}
            aria-describedby={error ? `rest-error-${row.id}` : undefined}
            readonly={saving}
            bind:value={row.value}
            oninput={() => (row.status = "idle")}
            onchange={() => commit(row)}
          />
          days
        </span>
      </label>
      {#if saving}
        <small class="muted" role="status">Saving {row.name}…</small>
      {:else if error}
        <p class="note note-error my-2" role="alert" id={`rest-error-${row.id}`}>
          {row.name}: {row.status === "invalid" ? "Enter 0 to 365 whole days or leave blank." : "Couldn’t save the minimum rest."}
        </p>
        <div class="flex flex-wrap gap-2">
          {#if row.status === "failed"}
            <button type="button" class="btn" onclick={() => commit(row)}>Retry</button>
          {/if}
          <button type="button" class="btn btn-quiet" onclick={() => revert(row)}>Revert</button>
        </div>
      {/if}
    </div>
  {/each}
</div>
