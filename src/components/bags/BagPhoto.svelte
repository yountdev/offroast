<script lang="ts">
  import { NETWORK_ERROR, actions, demo } from "../../lib/client";
  import { onDestroy, untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { bagImageSrc } from "../../lib/ui";
  import {
    PHOTO_ACCEPT,
    createBagPhotoUploadHandler,
    createImageWatcher,
    createObjectUrlOwner,
  } from "../../lib/upload-photo";
  import type { Bag } from "../../lib/db/bags";

  let {
    bag,
    imgSrc = null,
    alt = "",
  }: {
    bag: Bag;
    imgSrc?: string | null;
    alt?: string;
  } = $props();

  let busyAction = $state<"pick" | "upload" | "remove" | null>(null);
  let error = $state("");
  let imageKey = $state<string | null>(untrack(() => bag.image_key));
  let previewSrc = $state<string | null>(untrack(() => imgSrc));
  let imgStatus = $state<"loading" | "loaded" | "failed">("loading");
  let imageChoices = $state<string[]>([]);
  let confirmRemove = $state(false);
  let pickTrigger = $state<HTMLButtonElement>();
  let uploadInput = $state<HTMLInputElement>();
  let removeTrigger = $state<HTMLButtonElement>();
  let keepBtn = $state<HTMLButtonElement>();
  const objectUrl = createObjectUrlOwner();
  const busy = $derived(busyAction !== null);
  const photoAlt = $derived(alt || bag.name || "Bag photo");

  onDestroy(objectUrl.revoke);

  const watchImage = createImageWatcher({
    completeCheck: "decode",
    onStatus(status) {
      imgStatus = status;
    },
  });

  async function pickProductImage() {
    busyAction = "pick";
    error = "";
    let singleUrl: string | null = null;
    try {
      const res = await actions.bags.listImages({ id: bag.id });
      if (res.error) {
        error = res.error.message;
        return;
      }
      if (res.data.urls.length === 1) {
        singleUrl = res.data.urls[0];
      } else {
        imageChoices = res.data.urls;
      }
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busyAction = null;
    }
    if (singleUrl) {
      await selectImageChoice(singleUrl);
    }
  }

  async function selectImageChoice(imageUrl: string) {
    busyAction = "pick";
    error = "";
    try {
      const saved = await actions.bags.setImageFromUrl({ id: bag.id, imageUrl });
      if (saved.error) {
        error = saved.error.message;
        return;
      }
      objectUrl.revoke();
      imageKey = saved.data.image_key;
      previewSrc = bagImageSrc({ id: bag.id, image_key: saved.data.image_key });
      imgStatus = "loading";
      imageChoices = [];
      showToast("Photo updated.", { tone: "open" });
      void restoreFocus(() => pickTrigger, () => uploadInput);
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busyAction = null;
    }
  }

  const uploadPhoto = createBagPhotoUploadHandler({
    getBagId: () => bag.id,
    objectUrl,
    setBusy: (isBusy) => {
      busyAction = isBusy ? "upload" : null;
    },
    setError: (message) => {
      error = message;
    },
    onUploaded: ({ previewUrl, imageKey: nextKey }) => {
      previewSrc = previewUrl;
      imgStatus = "loading";
      imageKey = nextKey;
      imageChoices = [];
    },
  });

  async function removePhoto() {
    busyAction = "remove";
    error = "";
    try {
      const res = await actions.bags.removeImage({ id: bag.id });
      if (res.error) {
        error = res.error.message;
        return;
      }
      objectUrl.revoke();
      imageKey = null;
      previewSrc = null;
      imgStatus = "loading";
      confirmRemove = false;
      showToast("Photo removed.", { tone: "muted" });
      void restoreFocus(() => pickTrigger, () => uploadInput);
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busyAction = null;
    }
  }

  function keep() {
    confirmRemove = false;
    void restoreFocus(() => removeTrigger, () => pickTrigger ?? uploadInput);
  }

  function dismissChoices() {
    imageChoices = [];
    void restoreFocus(() => pickTrigger, () => uploadInput);
  }
</script>

<div class="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-6">
  <div
    data-photo-preview
    aria-hidden={!previewSrc || imgStatus === "failed" ? "true" : undefined}
    class="size-24 shrink-0 overflow-hidden rounded-md border border-line bg-sunken"
  >
    {#if previewSrc && imgStatus !== "failed"}
      {#key previewSrc}
        <img src={previewSrc} alt={photoAlt} class="block size-full object-cover" {@attach watchImage} />
      {/key}
    {/if}
  </div>

  <div class="flex min-w-0 flex-1 flex-col gap-2.5">
    <div class="flex flex-wrap items-center gap-2 font-ui text-label">
      {#if bag.product_url && !demo}
        <button bind:this={pickTrigger} type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={pickProductImage}>
          {busyAction === "pick" ? "Fetching…" : imageKey ? "Change image" : "Pick image"}
        </button>
      {/if}
      <label class={`btn btn-small btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${busy ? "opacity-60" : ""}`}>
        {busyAction === "upload" ? "Uploading…" : "Upload photo"}
        <input bind:this={uploadInput} type="file" accept={PHOTO_ACCEPT} class="sr-only" disabled={busy} onchange={uploadPhoto} />
      </label>
      {#if imageKey}
        {#if confirmRemove}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <span class="inline-flex flex-wrap items-center gap-2" onkeydown={(e) => e.key === "Escape" && keep()}>
            <span class="text-muted">Remove photo?</span>
            <button type="button" class="btn btn-small btn-danger" disabled={busy} onclick={removePhoto}>Yes, remove</button>
            <button bind:this={keepBtn} type="button" class="btn btn-small btn-quiet" onclick={keep}>Keep</button>
          </span>
        {:else}
          <button
            bind:this={removeTrigger}
            type="button"
            class="btn btn-small btn-danger"
            disabled={busy}
            onclick={() => {
              confirmRemove = true;
              void focusAfterTick(() => keepBtn);
            }}
          >
            Remove image
          </button>
        {/if}
      {/if}
    </div>
    {#if error}
      <p class="note note-error" role="alert">{error}</p>
    {:else}
      <small class="muted font-ui text-label">
        {bag.product_url && !demo ? "Pick one from the product page or upload your own. " : ""}Photo changes save right away.
      </small>
    {/if}
  </div>
</div>

{#if imageChoices.length}
  <div class="rounded-md border border-line bg-sunken/50 p-3">
    <div class="mb-1 flex items-center justify-between gap-2 font-ui text-label text-muted">
      <span>Choose a photo from the product page</span>
      <button type="button" class="hit-inline inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-muted hover:text-ink pointer-coarse:px-2" onclick={dismissChoices}>
        Dismiss
      </button>
    </div>
    <div class="-mx-1.5 flex gap-2.5 overflow-x-auto px-1.5 py-1.5">
      {#each imageChoices as url, i (url)}
        <button
          type="button"
          data-photo-choice
          aria-label={`Use photo ${i + 1}`}
          disabled={busy}
          class="shrink-0 overflow-hidden rounded-md border border-line bg-surface p-0 transition-colors motion-reduce:transition-none hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
          onclick={() => selectImageChoice(url)}
        >
          <img src={url} alt="" class="size-20 object-cover" loading="lazy" />
        </button>
      {/each}
    </div>
  </div>
{/if}
