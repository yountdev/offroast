<script lang="ts">
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import { importAddedBags } from "../../lib/demo-import-client";
  import { focusAfterTick } from "../../lib/focus";
  import LiveStatus from "../LiveStatus.svelte";

  const PASSKEY_NEXT = "/settings/account?from=email#passkeys";

  let found = $state.raw<AddedBags | null>(null);
  let copy = $state(false);
  let progress = $state("");
  let error = $state("");
  let done = $state(false);
  let target = $state("/");
  let controls = $state<HTMLDivElement>();
  let primaryLink = $state<HTMLAnchorElement>();

  onMount(async () => {
    const read = import("../../demo/added")
      .then((demo) => demo.readAddedBags())
      .then((bags) => {
        if (bags && !done && !progress) {
          found = bags;
          copy = true;
        }
      });
    // A slow download shouldn't hold anyone here for long.
    const limit = new Promise((resolve) => setTimeout(resolve, 10_000));
    // It fails when there's no demo here or it can't be read. There's nothing to offer then.
    await Promise.race([read, limit]).catch(() => {});
  });

  const count = $derived(found?.bags.length ?? 0);
  const noun = $derived(count === 1 ? "bag" : "bags");

  async function finish(next: string) {
    if (progress) return;
    target = next;
    if (!copy || !found) return window.location.assign(next);
    error = "";
    const outcome = await importAddedBags(found, (message) => {
      progress = message;
    });
    if (!outcome.ok) {
      error = outcome.error;
      return;
    }
    if (!outcome.missed) return window.location.assign(next);
    const shouldFocusDone = !!controls?.contains(document.activeElement);
    done = true;
    error = `Your bags are here, but ${outcome.missed === 1 ? "a photo" : `${outcome.missed} photos`} didn’t copy. You can add ${outcome.missed === 1 ? "it" : "them"} from each bag’s page.`;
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
    <ul id="demo-bags" class="muted m-0 mt-1 grid list-none gap-0.5 p-0 pl-8 text-ui">
      {#each found.bags.slice(0, 5) as bag (bag.key)}<li class="truncate">{bag.title}</li>{/each}
      {#if count > 5}<li>and {count - 5} more</li>{/if}
    </ul>
    <p id="demo-bags-note" class="muted m-0 mt-2 pl-8 text-label">Orders, prices and demo settings stay behind.</p>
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
