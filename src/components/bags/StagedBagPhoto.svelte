<script lang="ts">
  import { restoreFocus } from "../../lib/focus";
  import { shrinkPhoto } from "../../lib/shrink-photo";
  import { PHOTO_ACCEPT, validatePhotoFile } from "../../lib/upload-photo";

  let {
    previewUrl = null,
    onSelect,
    onRemove,
  }: {
    previewUrl?: string | null;
    onSelect: (file: File) => void;
    onRemove: () => void;
  } = $props();

  let preparing = $state(false);
  let error = $state("");
  let uploadInput = $state<HTMLInputElement>();

  async function pickPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    if (!picked) return;
    preparing = true;
    error = "";
    try {
      const file = await shrinkPhoto(picked);
      const invalid = validatePhotoFile(file);
      if (invalid) {
        error = invalid;
        return;
      }
      onSelect(file);
    } catch {
      error = "Couldn’t read that image. Try another file.";
    } finally {
      preparing = false;
      input.value = "";
    }
  }

  function removePhoto() {
    error = "";
    onRemove();
    void restoreFocus(() => uploadInput);
  }
</script>

<div class="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-5">
  <div
    data-photo-preview
    aria-hidden={!previewUrl ? "true" : undefined}
    class="size-20 shrink-0 overflow-hidden rounded-md border border-line bg-sunken"
  >
    {#if previewUrl}
      <img src={previewUrl} alt="Selected bag preview" class="block size-full object-cover" />
    {/if}
  </div>

  <div class="flex min-w-0 flex-1 flex-col gap-2">
    <div class="flex flex-wrap items-center gap-2 font-ui text-label">
      <label
        class={`btn btn-small btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${preparing ? "opacity-60" : ""}`}
      >
        {preparing ? "Preparing…" : previewUrl ? "Replace photo" : "Upload photo"}
        <input
          bind:this={uploadInput}
          type="file"
          accept={PHOTO_ACCEPT}
          class="sr-only"
          disabled={preparing}
          onchange={pickPhoto}
        />
      </label>
      {#if previewUrl}
        <button type="button" class="btn btn-small btn-quiet" disabled={preparing} onclick={removePhoto}>
          Remove image
        </button>
      {/if}
    </div>
    {#if error}
      <p class="note note-error m-0" role="alert">{error}</p>
    {:else}
      <small class="muted font-ui text-label">
        {previewUrl
          ? "This photo will be saved when you add the bag."
          : "Upload a bag photo to save with this bag and skip automatic URL fetching."}
      </small>
    {/if}
  </div>
</div>
