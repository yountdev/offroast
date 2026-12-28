<script lang="ts">
  import { NETWORK_ERROR, actions, demo, upload } from "../../lib/client";
  import { onDestroy, untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { shrinkPhoto } from "../../lib/shrink-photo";
  import { bagImageSrc } from "../../lib/ui";
  import type { Bag } from "../../lib/db/bags";

  let {
    bag,
    imgSrc = null,
    alt = "",
    disabled = false,
  }: {
    bag: Bag;
    imgSrc?: string | null;
    alt?: string;
    disabled?: boolean;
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
  let ownedObjectUrl: string | null = null;
  const busy = $derived(disabled || busyAction !== null);
  const photoAlt = $derived(alt || bag.name || "Bag photo");

  function revokeOwnedUrl() {
    if (ownedObjectUrl) {
      URL.revokeObjectURL(ownedObjectUrl);
      ownedObjectUrl = null;
    }
  }

  onDestroy(revokeOwnedUrl);

  function watchImage(img: HTMLImageElement) {
    const onLoad = () => {
      imgStatus = "loaded";
    };
    const onError = () => {
      imgStatus = "failed";
    };
    img.addEventListener("load", onLoad);
    img.addEventListener("error", onError);
    if (img.complete && img.naturalWidth > 0) imgStatus = "loaded";
    // An image that failed before hydration never fires error again.
    else if (img.complete) img.decode?.().catch(() => img.isConnected && onError());
    return () => {
      img.removeEventListener("load", onLoad);
      img.removeEventListener("error", onError);
    };
  }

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
      revokeOwnedUrl();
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

  const MAX_UPLOAD_ERROR_LENGTH = 200;
  const UPLOAD_FAILED = "Upload failed.";

  async function readUploadError(res: Response): Promise<string> {
    const contentType = res.headers?.get?.("content-type")?.trim().toLowerCase() ?? "";
    if (contentType && !contentType.startsWith("text/plain")) return UPLOAD_FAILED;
    const text = (await res.text()).trim();
    if (!text || /<[a-z!/][\s\S]*>/i.test(text) || text.length > MAX_UPLOAD_ERROR_LENGTH) return UPLOAD_FAILED;
    return text;
  }

  async function uploadPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    if (!picked) return;
    busyAction = "upload";
    error = "";
    try {
      const file = await shrinkPhoto(picked);
      const form = new FormData();
      form.set("file", file);
      const res = demo ? await upload(bag.id, file) : await fetch(`/api/bags/${bag.id}/image`, { method: "POST", body: form });
      if (!res.ok) {
        error = await readUploadError(res);
        return;
      }
      let nextKey: string | null = `upload-${bag.id}`;
      try {
        const data = (await res.json()) as { image_key?: string };
        if (data.image_key) nextKey = data.image_key;
      } catch {}
      revokeOwnedUrl();
      ownedObjectUrl = URL.createObjectURL(file);
      previewSrc = ownedObjectUrl;
      imgStatus = "loading";
      imageKey = nextKey;
      imageChoices = [];
      showToast("Photo uploaded.", { tone: "open" });
    } catch {
      error = NETWORK_ERROR;
    } finally {
      busyAction = null;
      input.value = "";
    }
  }

  async function removePhoto() {
    busyAction = "remove";
    error = "";
    try {
      const res = await actions.bags.removeImage({ id: bag.id });
      if (res.error) {
        error = res.error.message;
        return;
      }
      revokeOwnedUrl();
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
        <input bind:this={uploadInput} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" class="sr-only" disabled={busy} onchange={uploadPhoto} />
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
