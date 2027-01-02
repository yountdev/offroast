<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import {
    DEMO_IMPORT_EXCLUDED_NOTE,
    type ImportAddedResult,
    importAddedBags,
    loadAddedBags,
    missedPhotosMessage,
  } from "../../lib/demo-import-client";
  import { focusAfterTick } from "../../lib/focus";
  import LiveStatus from "../LiveStatus.svelte";
  import DemoBagPreviewList from "./DemoBagPreviewList.svelte";

  const PASSKEY_NEXT = "/settings/account?from=email#passkeys";

  // Without this the component accepts no attributes at all, not even client:load.
  let {}: Record<string, unknown> = $props();

  let found = $state.raw<AddedBags | null>(null);
  let copy = $state(false);
  let progress = $state("");
  let error = $state("");
  let done = $state(false);
  let target = $state("/");
  let controls = $state<HTMLDivElement>();
  let primaryLink = $state<HTMLAnchorElement>();

  let unmounted = false;
  let importing = false;

  onMount(() => {
    void loadAddedBags().then((result) => {
      if (unmounted) {
        if (result.status === "ready") result.found.close();
        return;
      }
      if (result.status === "ready") {
        if (!done && !progress) {
          found = result.found;
          copy = true;
        } else {
          result.found.close();
        }
      } else if (result.status === "error" || result.status === "timeout") {
        if (!done && !progress) {
          error = result.error;
        }
      }
    });
    return () => {
      unmounted = true;
      // A running copy still needs the database, and closes it when it's done.
      if (!importing) found?.close();
    };
  });

  const count = $derived(found?.bags.length ?? 0);
  const noun = $derived(count === 1 ? "bag" : "bags");

  async function finish(next: string) {
    if (progress) return;
    target = next;
    if (!copy || !found) return window.location.assign(next);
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
    if (!outcome.missed) return window.location.assign(next);
    const shouldFocusDone = !!controls?.contains(document.activeElement);
    done = true;
    error = missedPhotosMessage(outcome.missed);
    if (shouldFocusDone) {
      await focusAfterTick(() => primaryLink);
    }
  }
</script>

{#if found && !done}
  <div class="mt-6 border-t border-line pt-5">
    <label class="flex min-h-11 items-center gap-3">
      <input type="checkbox" class="size-5 shrink-0 accent-accent" bind:checked={copy} disabled={!!progress} aria-describedby="demo-bags demo-bags-note" />
      <span>Copy the {count === 1 ? "bag" : `${count} bags`} you added in the demo</span>
    </label>
    <DemoBagPreviewList id="demo-bags" bags={found.bags} class="mt-1 pl-8 text-ui" />
    <p id="demo-bags-note" class="muted m-0 mt-2 pl-8 text-label">{DEMO_IMPORT_EXCLUDED_NOTE}</p>
  </div>
{/if}

<LiveStatus message={progress} politeness="status" debounce={250} />
<LiveStatus
  message={error}
  politeness="alert"
  visibility={error ? "visible" : "sr-only"}
  class={error ? "block note note-error mt-5" : ""}
/>

<div bind:this={controls} class="mt-6 flex flex-wrap gap-2">
  {#if done}
    {#if target === PASSKEY_NEXT}
      <a bind:this={primaryLink} class="btn" href={target}>Add a passkey</a>
      <a class="btn btn-quiet" href="/">See your {noun}</a>
    {:else}
      <a bind:this={primaryLink} class="btn" href={target}>See your {noun}</a>
    {/if}
  {:else}
    <button type="button" class="btn" onclick={() => finish(PASSKEY_NEXT)} aria-disabled={!!progress || undefined}>{progress || (found && copy ? `Copy ${noun} and add a passkey` : "Add a passkey")}</button>
    <button type="button" class="btn btn-quiet" onclick={() => finish("/")} aria-disabled={!!progress || undefined}>{found && copy ? `Copy ${noun} only` : "Not now"}</button>
  {/if}
</div>
