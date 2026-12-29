<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import {
    DEMO_IMPORT_EXCLUDED_NOTE,
    importAddedBags,
    loadAddedBags,
    missedPhotosMessage,
  } from "../../lib/demo-import-client";
  import { plural } from "../../lib/ui";
  import DemoBagPreviewList from "./DemoBagPreviewList.svelte";

  let found = $state.raw<AddedBags | null>(null);
  let progress = $state("");
  let error = $state("");
  let copied = $state(0);
  let done = $state(false);

  onMount(async () => {
    const bags = await loadAddedBags();
    if (bags) found = bags;
  });

  const count = $derived(found?.bags.length ?? 0);

  async function importBags() {
    if (!found || progress) return;
    error = "";
    const outcome = await importAddedBags(found, (message) => {
      progress = message;
    });
    if (!outcome.ok) {
      error = outcome.error;
      return;
    }
    copied = outcome.count;
    done = true;
    if (outcome.missed) {
      error = missedPhotosMessage(outcome.missed);
    }
  }
</script>

{#if found}
  <div class="settings-panel mt-3">
    <div class="settings-row settings-row-wrap">
      <div class="settings-row-text">
        <span class="settings-row-title">Import demo bags</span>
        {#if done}
          <span class="settings-row-hint" role="status">{plural(copied, "demo bag")} from this browser {copied === 1 ? "is" : "are"} now in your account. Any that were already there were left as is.</span>
        {:else}
          <span class="settings-row-hint">Found {plural(count, "bag")} you added in the demo in this browser. {DEMO_IMPORT_EXCLUDED_NOTE}</span>
          <DemoBagPreviewList bags={found.bags} class="mt-1.5 text-label" />
        {/if}
      </div>
      <div class="settings-row-control">
        {#if done}
          <a class="btn btn-quiet" href="/">See your {count === 1 ? "bag" : "bags"}</a>
        {:else}
          <button type="button" class="btn btn-quiet" onclick={importBags} disabled={!!progress}>
            {progress || `Import ${plural(count, "bag")}`}
          </button>
        {/if}
      </div>
    </div>
  </div>
  {#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
{/if}
