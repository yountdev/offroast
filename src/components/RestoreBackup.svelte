<script lang="ts">
  import { NETWORK_ERROR } from "../lib/client";
  import { withRecentSignIn } from "../lib/confirm-identity.svelte";
  import type { RestoreSummary } from "../lib/db/restore";
  import { plural } from "../lib/ui";
  import type { RestoreChoices, RestorePlan } from "../shared/restore-plan";
  import {
    formatBackupPreview,
    inspectBackupText,
    MAX_BACKUP_BYTES,
    type BackupPreview,
    type RestoreMode,
  } from "../shared/backup-preview";
  import Icon from "./Icon.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import RestoreReview from "./RestoreReview.svelte";

  let {
    onRestored,
    onStatus,
    onAlert,
  }: {
    onRestored?: () => void;
    onStatus?: (message: string) => void;
    onAlert?: (message: string) => void;
  } = $props();

  let open = $state(false);
  let fileName = $state("");
  let fileSize = $state(0);
  let parsedData = $state.raw<Record<string, unknown> | null>(null);
  let preview = $state<BackupPreview | null>(null);
  let mode = $state<RestoreMode>("merge");
  let replaceConfirmed = $state(false);
  let busy = $state(false);
  let review = $state.raw<{ plan: RestorePlan; reviewed: string } | null>(null);
  let error = $state("");
  let doneMessage = $state("");
  let fileInput = $state<HTMLInputElement>();
  let toggleBtn = $state<HTMLButtonElement>();

  const previewSummary = $derived(preview ? formatBackupPreview(preview) : "");
  const statusMessage = $derived(busy ? (mode === "merge" && !review ? "Reading backup…" : "Restoring backup…") : doneMessage);
  const canRestore = $derived(Boolean(parsedData) && !busy && (mode === "merge" || replaceConfirmed));

  $effect(() => {
    onStatus?.(statusMessage);
  });

  $effect(() => {
    onAlert?.(error);
  });

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatCompletion(summary: RestoreSummary): string {
    const addedParts: string[] = [];
    if (summary.added.bags) addedParts.push(plural(summary.added.bags, "bag"));
    if (summary.added.roasters) addedParts.push(plural(summary.added.roasters, "roaster"));
    if (summary.added.origins) addedParts.push(plural(summary.added.origins, "origin"));
    if (summary.added.tags) addedParts.push(plural(summary.added.tags, "tag"));
    if (summary.added.freezes) addedParts.push(plural(summary.added.freezes, "freeze"));
    if (summary.added.notes) addedParts.push(plural(summary.added.notes, "note"));
    if (summary.added.orders) addedParts.push(plural(summary.added.orders, "order"));
    if (summary.added.settings) addedParts.push("settings");

    const skippedTotal =
      summary.skipped.bags +
      summary.skipped.roasters +
      summary.skipped.origins +
      summary.skipped.tags +
      summary.skipped.freezes +
      summary.skipped.notes +
      summary.skipped.orders;

    if (summary.updated) addedParts.push(`updates to ${plural(summary.updated, "bag")}`);

    const verb = summary.mode === "replace" ? "Replaced your account data with" : "Restored";
    if (!addedParts.length) {
      if (summary.mode === "merge" && skippedTotal > 0) {
        return "Everything in this backup is already in your account. Nothing new was added.";
      }
      return summary.mode === "replace" ? "Replaced your account data with this backup." : "Backup restored.";
    }
    const list =
      addedParts.length > 1 ? `${addedParts.slice(0, -1).join(", ")} and ${addedParts.at(-1)}` : addedParts[0];
    const skippedNote =
      summary.mode === "merge" && skippedTotal > 0 ? " Everything else was left as it was." : "";
    return `${verb} ${list}.${skippedNote}`;
  }

  function resetSelection() {
    fileName = "";
    fileSize = 0;
    parsedData = null;
    preview = null;
    review = null;
    mode = "merge";
    replaceConfirmed = false;
    error = "";
    doneMessage = "";
    if (fileInput) fileInput.value = "";
  }

  function toggleDrawer() {
    open = !open;
    if (!open && !busy) {
      error = "";
    }
  }

  function cancel() {
    if (busy) return;
    resetSelection();
    open = false;
    toggleBtn?.focus();
  }

  async function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    error = "";
    doneMessage = "";
    parsedData = null;
    preview = null;
    review = null;
    replaceConfirmed = false;
    fileName = file.name;
    fileSize = file.size;

    if (file.size > MAX_BACKUP_BYTES) {
      error = "This backup file is too large (maximum 5 MB).";
      input.value = "";
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      error = "Couldn't read the selected file.";
      input.value = "";
      return;
    }

    const result = inspectBackupText(text);
    if (!result.ok) {
      error = result.error;
      input.value = "";
      return;
    }

    parsedData = result.raw;
    preview = result.preview;
    // Replace would delete whatever the file leaves out.
    if (preview.partial) mode = "merge";
  }

  type Reply = { summary?: RestoreSummary; plan?: RestorePlan; reviewed?: string };

  async function postRestore(
    extra: { preview?: boolean; choices?: RestoreChoices; reviewed?: string } = {},
  ): Promise<{ data?: Reply; error?: { code: string; message: string } }> {
    let res: Response;
    try {
      res = await fetch("/api/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, backup: parsedData, ...extra }),
      });
    } catch {
      return { error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } };
    }

    const body = (await res.json().catch(() => null)) as (Reply & {
      ok?: boolean;
      error?: string;
      code?: string;
    }) | null;

    if (!res.ok) {
      if (res.status === 403) {
        return { error: { code: "FORBIDDEN", message: body?.error || "Confirm it's you first." } };
      }
      if (res.status === 413) {
        return { error: { code: "PAYLOAD_TOO_LARGE", message: body?.error || "This backup file is too large (maximum 5 MB)." } };
      }
      if (res.status === 400) {
        return { error: { code: "BAD_REQUEST", message: body?.error || "This backup file couldn't be restored." } };
      }
      return {
        error: {
          code: body?.code || "SERVER_ERROR",
          message: body?.error || "Couldn't restore your backup right now. Try again in a moment.",
        },
      };
    }

    if (!body?.summary && !body?.plan) {
      return { error: { code: "SERVER_ERROR", message: "Couldn't restore your backup right now. Try again in a moment." } };
    }

    return { data: body };
  }

  async function loadReview() {
    busy = true;
    error = "";
    const outcome = await postRestore({ preview: true });
    busy = false;
    if (outcome.data?.plan && outcome.data.reviewed) {
      review = { plan: outcome.data.plan, reviewed: outcome.data.reviewed };
    } else {
      review = null;
      error = outcome.error?.message ?? "Couldn't read this backup right now. Try again in a moment.";
    }
  }

  function finish(summary: RestoreSummary) {
    doneMessage = formatCompletion(summary);
    parsedData = null;
    preview = null;
    review = null;
    replaceConfirmed = false;
    if (fileInput) fileInput.value = "";
    onRestored?.();
  }

  async function mergeReviewed(choices: RestoreChoices) {
    const reviewed = review?.reviewed;
    busy = true;
    error = "";
    const outcome = await postRestore({ choices, reviewed });
    busy = false;
    if (outcome.data?.summary) return finish(outcome.data.summary);
    // The account moved on, so the list is read again before anything is applied.
    if (outcome.error?.code === "CONFLICT") await loadReview();
    error = outcome.error?.message ?? "";
  }

  async function submitRestore() {
    if (!canRestore) return;
    if (mode === "merge") return loadReview();
    busy = true;
    error = "";
    doneMessage = "";
    try {
      const outcome = await withRecentSignIn(postRestore);
      if (!outcome) return;
      if (outcome.error) error = outcome.error.message;
      else if (outcome.data?.summary) finish(outcome.data.summary);
    } finally {
      busy = false;
    }
  }
</script>

<div class="settings-row settings-row-wrap">
  <div class="settings-row-text">
    <span class="settings-row-title">Restore from backup</span>
    <span class="settings-row-hint">Import an Off Roast JSON backup file into your account.</span>
  </div>
  <div class="settings-row-control">
    <button
      bind:this={toggleBtn}
      class="btn btn-quiet"
      type="button"
      aria-expanded={open}
      aria-controls={open ? "restore-drawer" : undefined}
      onclick={toggleDrawer}
    >
      {open ? "Close" : "Restore"}
      <Icon name={open ? "caret-up" : "caret-down"} size={14} />
    </button>
  </div>
</div>

{#if open}
  <div id="restore-drawer" class="grid gap-5 border-t border-line bg-sunken/50 px-4 py-5 sm:px-5">
    <input
      bind:this={fileInput}
      type="file"
      accept=".json,application/json"
      class="sr-only"
      aria-label="Backup JSON file"
      onchange={handleFileChange}
    />

    {#if doneMessage}
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface px-4 py-3.5">
        <p class="m-0 flex items-center gap-2 text-ui text-ink">
          <Icon name="check-circle" size={16} />
          <span>{doneMessage}</span>
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button class="btn btn-quiet btn-small" type="button" onclick={() => fileInput?.click()}>Restore another</button>
          <a class="btn btn-small" href="/">View your bags</a>
        </div>
      </div>
    {:else if review}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span class="truncate text-ui font-medium text-ink">{fileName}</span>
        <button class="row-action" type="button" disabled={busy} onclick={() => (review = null)}>Back</button>
      </div>
      {#if error}
        <p class="note note-error m-0">{error}</p>
      {/if}
      {#key review}
        <RestoreReview plan={review.plan} {busy} onMerge={mergeReviewed} onCancel={cancel} />
      {/key}
    {:else if parsedData && preview}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2 text-ui">
          <span class="text-accent"><Icon name="database" size={16} /></span>
          <span class="truncate font-medium text-ink tabular-nums">{fileName}</span>
          <span class="shrink-0 text-label text-muted tabular-nums">({formatBytes(fileSize)})</span>
        </div>
        <button class="row-action" type="button" disabled={busy} onclick={() => fileInput?.click()}>Change file</button>
      </div>

      <div class="rounded-md border border-line bg-surface px-3.5 py-2.5 text-label text-muted tabular-nums">
        {previewSummary}
      </div>

      <fieldset class="m-0 border-0 p-0">
        <legend class="mb-2 p-0 text-label text-muted">Restore mode</legend>
        <div class="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Restore mode">
          <label
            class={`flex cursor-pointer flex-col gap-1 rounded-lg border p-3.5 text-left transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${mode === "merge" ? "border-accent bg-surface ring-1 ring-accent" : "border-field bg-surface/70 hover:border-muted"}`}
          >
            <input
              type="radio"
              name="restore-mode"
              value="merge"
              class="sr-only"
              bind:group={mode}
              onchange={() => {
                replaceConfirmed = false;
                error = "";
              }}
            />
            <span class="flex items-start justify-between gap-2">
              <span class="text-ui font-medium text-ink">Merge with existing data</span>
              <span
                class={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${mode === "merge" ? "border-accent" : "border-muted/60"}`}
                aria-hidden="true"
              >
                {#if mode === "merge"}<span class="size-2 rounded-full bg-accent"></span>{/if}
              </span>
            </span>
            <span class="text-label text-muted">You review every change before anything is saved</span>
          </label>

          <label
            class={`flex cursor-pointer flex-col gap-1 rounded-lg border p-3.5 text-left transition-colors duration-150 motion-reduce:transition-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${mode === "replace" ? "border-accent bg-surface ring-1 ring-accent" : "border-field bg-surface/70 hover:border-muted"}`}
          >
            <input
              type="radio"
              name="restore-mode"
              value="replace"
              class="sr-only"
              disabled={preview?.partial}
              bind:group={mode}
              onchange={() => {
                error = "";
              }}
            />
            <span class="flex items-start justify-between gap-2">
              <span class="text-ui font-medium text-ink">Replace account data</span>
              <span
                class={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${mode === "replace" ? "border-accent" : "border-muted/60"}`}
                aria-hidden="true"
              >
                {#if mode === "replace"}<span class="size-2 rounded-full bg-accent"></span>{/if}
              </span>
            </span>
            <span class="text-label text-muted">
              {preview?.partial
                ? "Needs a backup of everything; this file holds only part"
                : "Clears current data first; requires sign-in confirmation"}
            </span>
          </label>
        </div>
      </fieldset>

      {#if mode === "replace"}
        <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-line bg-surface px-3.5 py-2.5 text-ui text-ink">
          <input type="checkbox" class="mt-0.5 accent-accent" bind:checked={replaceConfirmed} />
          <span>I understand this will replace my current bags, lists, orders and settings with this backup.</span>
        </label>
      {/if}

      <p class="m-0 text-label text-muted">Bag photos are not stored in JSON backups and can be added on each bag page.</p>

      {#if error}
        <p class="note note-error m-0">{error}</p>
      {/if}

      <div class="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
        <button class="btn btn-quiet" type="button" disabled={busy} onclick={cancel}>Cancel</button>
        <button
          class={mode === "replace" ? "btn btn-danger" : "btn"}
          type="button"
          disabled={!canRestore}
          onclick={submitRestore}
        >
          {#if mode === "merge"}
            {busy ? "Reading…" : "Review changes"}
          {:else}
            {busy ? "Restoring…" : "Restore backup"}
          {/if}
        </button>
      </div>
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="grid gap-1">
          <span class="text-ui text-ink">Select an Off Roast JSON backup file</span>
          <span class="text-label text-muted">Supports full and partial exports up to 5 MB. Bag photos are not included.</span>
        </div>
        <button class="btn btn-quiet" type="button" onclick={() => fileInput?.click()}>
          <Icon name="box-arrow-up" size={16} />
          Choose JSON file
        </button>
      </div>

      {#if error}
        <p class="note note-error m-0">{error}</p>
      {/if}
    {/if}
  </div>
{/if}

{#if !onStatus}
  <LiveStatus message={statusMessage} politeness="status" />
{/if}
{#if !onAlert}
  <LiveStatus message={error} politeness="alert" />
{/if}
