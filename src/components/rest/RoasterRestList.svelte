<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { plural, possessive } from "../../lib/ui";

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
    status: "idle" | "saving" | "saved" | "invalid" | "failed";
  }

  let { roasters, enabled = true }: { roasters: Roaster[]; enabled?: boolean } = $props();

  const rows = $state<Row[]>(
    untrack(() =>
      [...roasters]
        .sort((a, b) => Number(b.rest_min_days !== null) - Number(a.rest_min_days !== null))
        .map(({ id, name, rest_min_days }) => {
          const saved = rest_min_days?.toString() ?? "";
          return { id, name, value: saved, saved, status: "idle" as const };
        }),
    ),
  );

  let query = $state("");
  const savedTimers = new Map<number, ReturnType<typeof setTimeout>>();

  const customCount = $derived(rows.filter((r) => r.saved !== "").length);
  const filtered = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? rows.filter((r) => r.name.toLocaleLowerCase().includes(q)) : rows;
  });
  const hasPending = $derived(rows.some((r) => r.status === "saving" || r.value.trim() !== r.saved));

  $effect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!enabled || !hasPending) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      for (const timer of savedTimers.values()) clearTimeout(timer);
      savedTimers.clear();
    };
  });

  function clearTimer(id: number) {
    const timer = savedTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      savedTimers.delete(id);
    }
  }

  function revert(row: Row) {
    clearTimer(row.id);
    row.value = row.saved;
    row.status = "idle";
  }

  async function commit(row: Row) {
    if (row.status === "saving") return;
    clearTimer(row.id);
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
    row.status = "saved";
    savedTimers.set(
      row.id,
      setTimeout(() => {
        if (row.status === "saved") row.status = "idle";
        savedTimers.delete(row.id);
      }, 2000),
    );
    showToast(days === null ? `Cleared ${possessive(row.name)} rest.` : `${row.name} rests ${plural(days, "day")}.`);
  }
</script>

{#if rows.length === 0}
  <p class="muted m-0">No roasters yet.</p>
{:else}
  {#if rows.length > 8}
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2 font-ui">
      <input
        class="field field-small max-w-64"
        type="search"
        bind:value={query}
        aria-label="Filter roasters"
        placeholder="Filter roasters…"
      />
      <span class="text-[0.82rem] tabular-nums text-muted">{customCount} of {rows.length} with custom rest</span>
    </div>
  {/if}
  {#if filtered.length === 0}
    <p class="muted m-0">No roasters match “{query.trim()}”.</p>
  {:else}
    <div class="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] items-start gap-x-6 gap-y-1.5">
      {#each filtered as row (row.id)}
        {@const saving = row.status === "saving"}
        {@const error = row.status === "invalid" || row.status === "failed"}
        <div class="border-b border-line py-1.5 font-ui text-[0.9rem]">
          <label class="flex items-center justify-between gap-3">
            <span class="truncate" title={row.name}>{row.name}</span>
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
                oninput={() => {
                  clearTimer(row.id);
                  row.status = "idle";
                }}
                onkeydown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commit(row);
                  }
                }}
                onchange={() => {
                  if (row.status === "idle") commit(row);
                }}
              />
              days
            </span>
          </label>
          {#if saving}
            <small class="muted" role="status">Saving {row.name}…</small>
          {:else if row.status === "saved"}
            <small class="muted" role="status">Saved</small>
          {:else if error}
            <p class="note note-error my-2" role="alert" id={`rest-error-${row.id}`}>
              {row.name}: {row.status === "invalid" ? "Enter 0 to 365 whole days or leave blank." : "Couldn’t save the minimum rest."}
            </p>
            <div class="flex flex-wrap gap-2">
              {#if row.status === "failed"}
                <button type="button" class="btn btn-small" onclick={() => commit(row)}>Retry</button>
              {/if}
              <button type="button" class="btn btn-small btn-quiet" onclick={() => revert(row)}>Revert</button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
{/if}
