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
  let checking = $state(true);

  onMount(async () => {
    const read = import("../../demo/added").then((demo) => demo.readAddedBags()).then((bags) => void (found = bags));
    // A slow download shouldn't hold anyone here for long.
    const limit = new Promise((resolve) => setTimeout(resolve, 10_000));
    // It fails when there's no demo here or it can't be read. There's nothing to offer then.
    await Promise.race([read, limit]).catch(() => {});
    checking = false;
  });

  const count = $derived(found?.bags.length ?? 0);
  const noun = $derived(count === 1 ? "bag" : "bags");

  const UPLOAD_CONCURRENCY = 4;

  async function finish(next: string) {
    if (!copy || !found) return window.location.assign(next);
    error = "";
    progress = "Copying…";
    const result = await actions.account.importDemoBags({ bags: found.bags.map(({ title: _, ...bag }) => bag) }).catch(() => null);
    if (!result || result.error) {
      progress = "";
      error = result?.error?.message ?? "The connection dropped. Try again.";
      return;
    }
    const photos: { id: number; photo: File }[] = [];
    for (const { id, key } of result.data.bags) {
      const photo = found.photo(key);
      if (photo) photos.push({ id, photo });
    }
    let missed = 0;
    if (photos.length) {
      let nextPhoto = 0;
      let finished = 0;
      progress = `Copying photos (0/${photos.length})…`;
      const uploadOne = async ({ id, photo }: { id: number; photo: File }) => {
        try {
          const form = new FormData();
          form.set("file", await shrinkPhoto(photo));
          const sent = await fetch(`/api/bags/${id}/image`, { method: "POST", body: form }).catch(() => null);
          if (!sent?.ok) missed++;
        } catch {
          missed++;
        } finally {
          finished++;
          progress = `Copying photos (${finished}/${photos.length})…`;
        }
      };
      const worker = async () => {
        while (nextPhoto < photos.length) {
          await uploadOne(photos[nextPhoto++]);
        }
      };
      await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, photos.length) }, worker));
    }
    progress = "";
    if (!missed) return window.location.assign(next);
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
    <button type="button" class="btn" onclick={() => finish("/settings/account?from=email#passkeys")} disabled={checking || !!progress}>{progress || (checking ? "Checking for demo bags…" : copy ? `Copy ${noun} and add a passkey` : "Add a passkey")}</button>
    <button type="button" class="btn btn-quiet" onclick={() => finish("/")} disabled={checking || !!progress}>{copy ? `Copy ${noun} only` : "Not now"}</button>
  {/if}
</div>
