<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import { refresh } from "../../lib/client";
  import {
    DEMO_IMPORT_EXCLUDED_NOTE,
    type ImportAddedResult,
    importAddedBags,
    loadAddedBags,
    missedPhotosMessage,
  } from "../../lib/demo-import-client";
  import { focusAfterTick } from "../../lib/focus";
  import { reloadWithToast } from "../../lib/toast";
  import { plural } from "../../lib/ui";
  import LiveStatus from "../LiveStatus.svelte";
  import DemoBagPreviewList from "./DemoBagPreviewList.svelte";

  interface Props {
    variant?: "settings" | "queue";
  }

  let { variant = "settings" }: Props = $props();

  let found = $state.raw<AddedBags | null>(null);
  let progress = $state("");
  let error = $state("");
  let copied = $state(0);
  let done = $state(false);
  let controls = $state<HTMLDivElement>();
  let doneAction = $state<HTMLAnchorElement | HTMLButtonElement>();

  let unmounted = false;
  let importing = false;

  onMount(() => {
    void loadAddedBags().then((result) => {
      if (unmounted) {
        if (result.status === "ready") result.found.close();
        return;
      }
      if (result.status === "ready") {
        found = result.found;
      } else if (result.status === "error" || result.status === "timeout") {
        error = result.error;
      }
    });
    return () => {
      unmounted = true;
      // A running copy still needs the database, and closes it when it's done.
      if (!importing) found?.close();
    };
  });

  const count = $derived(found?.bags.length ?? 0);
  const doneMessage = $derived(
    done
      ? `${plural(copied, "demo bag")} from this browser ${copied === 1 ? "is" : "are"} now in your account. Any that were already there were left as is.`
      : "",
  );
  const statusMessage = $derived(done ? doneMessage : progress);

  async function importBags() {
    if (!found || progress) return;
    error = "";
    let outcome: ImportAddedResult;
    importing = true;
    try {
      outcome = await importAddedBags(found, (message) => {
        progress = message;
      });
    } catch {
      error = "Couldn’t copy your demo bags. Try again.";
      return;
    } finally {
      progress = "";
      importing = false;
      if (unmounted) found.close();
    }
    if (!outcome.ok) {
      error = outcome.error;
      return;
    }
    found.close();
    if (variant === "queue" && !outcome.missed) {
      reloadWithToast({ message: `Imported ${plural(outcome.count, "demo bag")}.` });
      return;
    }
    const shouldFocusDone = !!controls?.contains(document.activeElement);
    copied = outcome.count;
    done = true;
    if (outcome.missed) {
      error = missedPhotosMessage(outcome.missed);
    }
    if (shouldFocusDone) {
      await focusAfterTick(() => doneAction);
    }
  }
</script>

{#if found}
  {#if variant === "queue"}
    <div class="mt-6 border-t border-line pt-5">
      <p class="m-0 font-semibold">{done ? "Demo bags copied" : `Copy ${plural(count, "bag")} from the demo`}</p>
      {#if done}
        <p class="muted m-0 mt-1 text-ui">{doneMessage}</p>
      {:else}
        <p class="muted m-0 mt-1 text-ui">Found {plural(count, "bag")} you added in the demo in this browser. {DEMO_IMPORT_EXCLUDED_NOTE}</p>
        <DemoBagPreviewList bags={found.bags} class="mt-2 text-label" />
      {/if}
      <div bind:this={controls} class="mt-4">
        {#if done}
          <button bind:this={doneAction} type="button" class="btn btn-quiet" onclick={() => refresh()}>
            See your {count === 1 ? "bag" : "bags"}
          </button>
        {:else}
          <button type="button" class="btn btn-quiet" onclick={importBags} aria-disabled={!!progress || undefined}>
            {progress || `Copy ${plural(count, "bag")}`}
          </button>
        {/if}
      </div>
    </div>
  {:else}
    <div class="settings-panel mt-3">
      <div class="settings-row settings-row-wrap">
        <div class="settings-row-text">
          <span class="settings-row-title">Import demo bags</span>
          {#if done}
            <span class="settings-row-hint">{doneMessage}</span>
          {:else}
            <span class="settings-row-hint">Found {plural(count, "bag")} you added in the demo in this browser. {DEMO_IMPORT_EXCLUDED_NOTE}</span>
            <DemoBagPreviewList bags={found.bags} class="mt-1.5 text-label" />
          {/if}
        </div>
        <div bind:this={controls} class="settings-row-control">
          {#if done}
            <a bind:this={doneAction} class="btn btn-quiet" href="/">See your {count === 1 ? "bag" : "bags"}</a>
          {:else}
            <button type="button" class="btn btn-quiet" onclick={importBags} aria-disabled={!!progress || undefined}>
              {progress || `Import ${plural(count, "bag")}`}
            </button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
  <LiveStatus message={statusMessage} politeness="status" debounce={done ? 0 : 250} />
{/if}
<LiveStatus
  message={error}
  politeness="alert"
  visibility={error ? "visible" : "sr-only"}
  class={error ? "block note note-error mt-3" : ""}
/>
