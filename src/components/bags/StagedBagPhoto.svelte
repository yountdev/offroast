<script lang="ts">
  import { restoreFocus } from "../../lib/focus";
  import { shrinkPhoto } from "../../lib/shrink-photo";
  import { PHOTO_ACCEPT, validatePhotoFile } from "../../lib/upload-photo";
  import LiveStatus from "../LiveStatus.svelte";

  let {
    previewUrl = null,
    onSelect,
    onRemove,
  }: {
    previewUrl?: string | null;
    onSelect: (file: File) => void;
    onRemove: () => void;
  } = $props();

  const uid = $props.id();
  const errorId = `${uid}-error`;
  const hintId = `${uid}-hint`;

  let preparing = $state(false);
  let error = $state("");
  let status = $state("");
  let uploadInput = $state<HTMLInputElement>();

  function guardUploadClick(event: MouseEvent) {
    if (preparing) event.preventDefault();
  }

  async function pickPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (preparing) {
      input.value = "";
      return;
    }
    const picked = input.files?.[0];
    if (!picked) return;
    const replacing = Boolean(previewUrl);
    preparing = true;
    error = "";
    status = "";
    try {
      const file = await shrinkPhoto(picked);
      const invalid = validatePhotoFile(file);
      if (invalid) {
        error = invalid;
        return;
      }
      onSelect(file);
      status = replacing ? "Photo replaced." : "Photo ready.";
    } catch {
      error = "Couldn’t read that image. Try another file.";
    } finally {
      preparing = false;
      input.value = "";
      const active = document.activeElement;
      if (!active || active === document.body || active === uploadInput) {
        void restoreFocus(() => uploadInput);
      }
    }
  }

  function removePhoto() {
    if (preparing) return;
    error = "";
    status = "Photo removed.";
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
        class={`btn btn-small btn-quiet focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${preparing ? "cursor-progress opacity-60" : "cursor-pointer"}`}
      >
        {preparing ? "Preparing…" : previewUrl ? "Replace photo" : "Upload photo"}
        <input
          bind:this={uploadInput}
          type="file"
          accept={PHOTO_ACCEPT}
          class="sr-only"
          aria-disabled={preparing ? "true" : undefined}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? errorId : hintId}
          onclick={guardUploadClick}
          onchange={pickPhoto}
        />
      </label>
      {#if previewUrl}
        <button
          type="button"
          class="btn btn-small btn-quiet"
          aria-disabled={preparing ? "true" : undefined}
          onclick={removePhoto}
        >
          Remove image
        </button>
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
        {previewUrl
          ? "This photo will be saved when you add the bag."
          : "Upload a bag photo to save with this bag and skip automatic URL fetching."}
      </small>
    {/if}
    <LiveStatus message={status} politeness="status" visibility="sr-only" />
  </div>
</div>
