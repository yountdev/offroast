<script lang="ts">
  import { NETWORK_ERROR, actions, demo } from "../../lib/client";
  import { onDestroy, untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { focusAfterTick, focusLostOrOn, refocusIfLost, restoreFocus } from "../../lib/focus";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { bagImageSrc } from "../../lib/ui";
  import {
    PHOTO_ACCEPT,
    createBagPhotoUploadHandler,
    createImageWatcher,
    createObjectUrlOwner,
  } from "../../lib/upload-photo";
  import type { Bag } from "../../lib/db/bags";
  import LiveStatus from "../LiveStatus.svelte";

  let {
    bag,
    imgSrc = null,
    alt = "",
  }: {
    bag: Bag;
    imgSrc?: string | null;
    alt?: string;
  } = $props();

  const uid = $props.id();
  const errorId = `${uid}-error`;
  const hintId = `${uid}-hint`;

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
  let confirmRemoveBtn = $state<HTMLButtonElement>();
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

  const focusPicker = () => void restoreFocus(() => pickTrigger, () => uploadInput);

  function guardUploadClick(event: MouseEvent) {
    if (busy) event.preventDefault();
  }

  /** Sends one photo request and shows why if it fails. Resolves with nothing then. */
  async function attempt<T>(
    kind: "pick" | "remove",
    send: () => Promise<{ data?: T; error?: { message: string } }>,
  ): Promise<{ data: T } | undefined> {
    busyAction = kind;
    error = "";
    try {
      const res = await send();
      if (!res.error) return { data: res.data as T };
      error = res.error.message;
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busyAction = null;
    }
  }

  async function pickProductImage() {
    if (busy) return;
    const res = await attempt("pick", () => actions.bags.listImages({ id: bag.id }));
    if (!res) return void refocusIfLost(() => pickTrigger, () => uploadInput);
    if (res.data.urls.length === 1) await selectImageChoice(res.data.urls[0], pickTrigger);
    else imageChoices = res.data.urls;
  }

  async function selectImageChoice(imageUrl: string, trigger?: HTMLElement) {
    if (busy) return;
    const saved = await attempt("pick", () => actions.bags.setImageFromUrl({ id: bag.id, imageUrl }));
    if (!saved) return void refocusIfLost(() => trigger ?? pickTrigger, () => pickTrigger ?? uploadInput);
    objectUrl.revoke();
    imageKey = saved.data.image_key;
    previewSrc = bagImageSrc({ id: bag.id, image_key: saved.data.image_key });
    imgStatus = "loading";
    imageChoices = [];
    showToast("Photo updated.", { tone: "open" });
    focusPicker();
  }

  const runUploadPhoto = createBagPhotoUploadHandler({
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

  async function uploadPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (busy) {
      input.value = "";
      return;
    }
    if (!input.files?.[0]) return;
    await runUploadPhoto(event);
    if (focusLostOrOn(uploadInput)) {
      void restoreFocus(() => uploadInput);
    }
  }

  async function removePhoto() {
    if (busy) return;
    const res = await attempt("remove", () => actions.bags.removeImage({ id: bag.id }));
    if (!res) return void refocusIfLost(() => confirmRemoveBtn, () => pickTrigger ?? uploadInput);
    objectUrl.revoke();
    imageKey = null;
    previewSrc = null;
    imgStatus = "loading";
    confirmRemove = false;
    showToast("Photo removed.", { tone: "muted" });
    focusPicker();
  }

  function keep() {
    confirmRemove = false;
    void restoreFocus(() => removeTrigger, () => pickTrigger ?? uploadInput);
  }

  function dismissChoices() {
    imageChoices = [];
    focusPicker();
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
        <button
          bind:this={pickTrigger}
          type="button"
          class="btn btn-small btn-quiet"
          aria-disabled={busy ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
          onclick={pickProductImage}
        >
          {busyAction === "pick" ? "Fetching…" : imageKey ? "Change image" : "Pick image"}
        </button>
      {/if}
      <label
        class={`btn btn-small btn-quiet focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
      >
        {busyAction === "upload" ? "Uploading…" : "Upload photo"}
        <input
          bind:this={uploadInput}
          type="file"
          accept={PHOTO_ACCEPT}
          class="sr-only"
          aria-disabled={busy ? "true" : undefined}
          {...fieldErrorAttrs(Boolean(error), errorId, error ? undefined : hintId)}
          onclick={guardUploadClick}
          onchange={uploadPhoto}
        />
      </label>
      {#if imageKey}
        {#if confirmRemove}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <span class="inline-flex flex-wrap items-center gap-2" onkeydown={(e) => e.key === "Escape" && keep()}>
            <span class="text-muted">Remove photo?</span>
            <button
              bind:this={confirmRemoveBtn}
              type="button"
              class="btn btn-small btn-danger"
              aria-disabled={busy ? "true" : undefined}
              aria-describedby={error ? errorId : undefined}
              onclick={removePhoto}
            >
              Yes, remove
            </button>
            <button bind:this={keepBtn} type="button" class="btn btn-small btn-quiet" onclick={keep}>Keep</button>
          </span>
        {:else}
          <button
            bind:this={removeTrigger}
            type="button"
            class="btn btn-small btn-danger"
            aria-disabled={busy ? "true" : undefined}
            aria-describedby={error ? errorId : undefined}
            onclick={() => {
              if (busy) return;
              confirmRemove = true;
              void focusAfterTick(() => keepBtn);
            }}
          >
            Remove image
          </button>
        {/if}
      {/if}
    </div>
    <LiveStatus
      id={errorId}
      message={error}
      politeness="alert"
      visibility="visible"
      class="note note-error m-0 block empty:hidden"
    />
    {#if !error}
      <small id={hintId} class="muted font-ui text-label">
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
          aria-disabled={busy ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
          class="shrink-0 overflow-hidden rounded-md border border-line bg-surface p-0 transition-colors motion-reduce:transition-none hover:border-accent focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          onclick={(event) => selectImageChoice(url, event.currentTarget)}
        >
          <img src={url} alt="" class="size-20 object-cover" loading="lazy" />
        </button>
      {/each}
    </div>
  </div>
{/if}
