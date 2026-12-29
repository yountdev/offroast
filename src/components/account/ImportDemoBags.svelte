<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import { importAddedBags } from "../../lib/demo-import-client";
  import { focusAfterTick } from "../../lib/focus";
  import { plural } from "../../lib/ui";
  import LiveStatus from "../LiveStatus.svelte";

  let found = $state.raw<AddedBags | null>(null);
  let progress = $state("");
  let error = $state("");
  let copied = $state(0);
  let done = $state(false);
  let controls = $state<HTMLDivElement>();
  let doneLink = $state<HTMLAnchorElement>();

  onMount(async () => {
    const read = import("../../demo/added")
      .then((demo) => demo.readAddedBags())
      .then((bags) => {
        if (bags) found = bags;
      });
    const limit = new Promise((resolve) => setTimeout(resolve, 10_000));
    await Promise.race([read, limit]).catch(() => {});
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
    const outcome = await importAddedBags(found, (message) => {
      progress = message;
    });
    if (!outcome.ok) {
      error = outcome.error;
      return;
    }
    const shouldFocusDone = !!controls?.contains(document.activeElement);
    copied = outcome.count;
    done = true;
    if (outcome.missed) {
      error = `Your bags are here, but ${outcome.missed === 1 ? "a photo" : `${outcome.missed} photos`} didn’t copy. You can add ${outcome.missed === 1 ? "it" : "them"} from each bag’s page.`;
    }
    if (shouldFocusDone) {
      await focusAfterTick(() => doneLink);
    }
  }
</script>

{#if found}
  <div class="settings-panel mt-3">
    <div class="settings-row settings-row-wrap">
      <div class="settings-row-text">
        <span class="settings-row-title">Import demo bags</span>
        {#if done}
          <span class="settings-row-hint">{doneMessage}</span>
        {:else}
          <span class="settings-row-hint">Found {plural(count, "bag")} you added in the demo in this browser. Orders, prices and demo settings stay behind.</span>
          <ul class="muted m-0 mt-1.5 grid list-none gap-0.5 p-0 text-label">
            {#each found.bags.slice(0, 5) as bag (bag.key)}<li class="truncate">{bag.title}</li>{/each}
            {#if count > 5}<li>and {count - 5} more</li>{/if}
          </ul>
        {/if}
      </div>
      <div bind:this={controls} class="settings-row-control">
        {#if done}
          <a bind:this={doneLink} class="btn btn-quiet" href="/">See your {count === 1 ? "bag" : "bags"}</a>
        {:else}
          <button type="button" class="btn btn-quiet" onclick={importBags} aria-disabled={!!progress || undefined}>
            {progress || `Import ${plural(count, "bag")}`}
          </button>
        {/if}
      </div>
    </div>
  </div>
  <LiveStatus message={statusMessage} politeness="status" debounce={done ? 0 : 250} />
  <LiveStatus
    message={error}
    politeness="alert"
    visibility={error ? "visible" : "sr-only"}
    class={error ? "block note note-error mt-3" : ""}
  />
{/if}
