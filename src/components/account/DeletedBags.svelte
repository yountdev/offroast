<script lang="ts">
  import { untrack } from "svelte";
  import { actions } from "../../lib/client";
  import { showToast } from "../../lib/toast";

  interface Row {
    id: number;
    title: string;
    detail: string;
  }

  let { initial }: { initial: Row[] } = $props();
  let rows = $state(untrack(() => [...initial]));
  let busy = $state<number | null>(null);
  let error = $state("");

  async function restore(row: Row) {
    busy = row.id;
    error = "";
    const result = await actions.bags.restore({ id: row.id });
    busy = null;
    if (result.error) return void (error = result.error.message);
    rows = rows.filter((r) => r.id !== row.id);
    showToast("Restored", { description: row.title, tone: "open", link: { label: "All bags", href: "/all" } });
  }
</script>

<ul class="settings-panel">
  {#each rows as row (row.id)}
    <li class="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-title">{row.title}</span>
        <span class="settings-row-hint">{row.detail}</span>
      </div>
      <div class="settings-row-control">
        <button type="button" class="row-action" disabled={busy !== null} onclick={() => restore(row)} aria-label={`Restore ${row.title}`}>
          {busy === row.id ? "Restoring…" : "Restore"}
        </button>
      </div>
    </li>
  {:else}
    <li class="settings-row text-ui text-muted">Bags you delete can be restored here for 30 days.</li>
  {/each}
</ul>
{#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
