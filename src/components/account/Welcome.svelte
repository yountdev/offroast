<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount } from "svelte";
  import type { AddedBags } from "../../demo/added";
  import { shrinkPhoto } from "../../lib/shrink-photo";

  let found = $state.raw<AddedBags | null>(null);
  let copy = $state(false);
  let progress = $state("");
  let error = $state("");
  let done = $state(false);

  onMount(async () => {
    try {
      found = await (await import("../../demo/added")).readAddedBags();
    } catch {
      // No demo here, or it can't be read. There's nothing to offer.
    }
  });

  const count = $derived(found?.bags.length ?? 0);
  const noun = $derived(count === 1 ? "bag" : "bags");

  async function finish() {
    if (!copy || !found) return window.location.assign("/");
    error = "";
    progress = "Copying…";
    const { data, error: failed } = await actions.account.importDemoBags({ bags: found.bags.map(({ title: _, ...bag }) => bag) });
    if (failed) {
      progress = "";
      error = failed.message;
      return;
    }
    let missed = 0;
    for (const { id, key } of data.bags) {
      const photo = found.photo(key);
      if (!photo) continue;
      progress = "Copying photos…";
      const sent = await shrinkPhoto(photo).then((body) => fetch(`/api/bags/${id}/image`, { method: "POST", headers: { "Content-Type": body.type }, body })).catch(() => null);
      if (!sent?.ok) missed++;
    }
    progress = "";
    if (!missed) return window.location.assign("/");
    done = true;
    error = `Your bags are here, but ${missed === 1 ? "a photo" : `${missed} photos`} didn’t copy. You can add ${missed === 1 ? "it" : "them"} from each bag’s page.`;
  }
</script>

{#if found && !done}
  <div class="mt-6 border-t border-line pt-5">
    <label class="flex min-h-11 items-center gap-3">
      <input type="checkbox" class="size-5 shrink-0 accent-accent" bind:checked={copy} disabled={!!progress} aria-describedby="demo-bags" />
      <span>Copy the {count === 1 ? "bag" : `${count} bags`} you added in the demo</span>
    </label>
    <ul id="demo-bags" class="muted m-0 mt-1 grid list-none gap-0.5 p-0 pl-8 text-ui">
      {#each found.bags.slice(0, 5) as bag (bag.key)}<li class="truncate">{bag.title}</li>{/each}
      {#if count > 5}<li>and {count - 5} more</li>{/if}
    </ul>
  </div>
{/if}

{#if error}<p class="note note-error mt-5" role="alert">{error}</p>{/if}

<div class="mt-6 flex flex-wrap gap-2">
  {#if done}
    <a class="btn" href="/">See your {noun}</a>
  {:else}
    <button type="button" class="btn" onclick={finish} disabled={!!progress}>{progress || (copy ? `Copy ${noun} and continue` : "Continue")}</button>
    <a class="btn btn-quiet" href="/settings/account?from=email#passkeys">Add a passkey</a>
  {/if}
</div>
