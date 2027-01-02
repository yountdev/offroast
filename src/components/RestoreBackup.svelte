<script lang="ts">
  import { tick } from "svelte";
  import { NETWORK_ERROR, parseApiError } from "../lib/client";
  import { withRecentSignIn } from "../lib/confirm-identity.svelte";
  import type { RestoreSummary } from "../lib/db/restore";
  import { restoreFocus } from "../lib/focus";
  import { plural } from "../lib/ui";
  import { guardUnsavedChanges } from "../lib/unsaved";
  import type { RestoreChoices, RestorePlan } from "../shared/restore-plan";
  import { inspectBackupText, MAX_BACKUP_BYTES } from "../shared/backup-preview";
  import Icon from "./Icon.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import RestoreReview, { createRestoreReviewDraft, type RestoreReviewDraft } from "./RestoreReview.svelte";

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
  let parsedData = $state.raw<Record<string, unknown> | null>(null);
  let busy = $state(false);
  let chooseButton = $state<HTMLButtonElement>();
  let viewLink = $state<HTMLAnchorElement>();
  let review = $state.raw<{ plan: RestorePlan; reviewed: string; draft: RestoreReviewDraft } | null>(null);
  let error = $state("");
  let doneMessage = $state("");
  let fileInput = $state<HTMLInputElement>();
  let toggleBtn = $state<HTMLButtonElement>();
  let drawerEl = $state<HTMLDivElement>();

  const statusMessage = $derived(busy ? (review ? "Merging backup…" : "Reading backup…") : doneMessage);

  $effect(() => {
    onStatus?.(statusMessage);
  });

  $effect(() => {
    onAlert?.(error);
  });

  $effect(() => guardUnsavedChanges(() => busy || review !== null));

  function formatCompletion(summary: RestoreSummary): string {
    const addedParts: string[] = [];
    if (summary.added.bags) addedParts.push(plural(summary.added.bags, "bag"));
    if (summary.added.roasters) addedParts.push(plural(summary.added.roasters, "roaster"));
    if (summary.added.origins) addedParts.push(plural(summary.added.origins, "origin"));
    if (summary.added.tags) addedParts.push(plural(summary.added.tags, "tag"));
    if (summary.added.freezes) addedParts.push(plural(summary.added.freezes, "freeze"));
    if (summary.added.notes) addedParts.push(plural(summary.added.notes, "note"));
    if (summary.added.orders) addedParts.push(plural(summary.added.orders, "order"));
    if (summary.added.subscriptions) addedParts.push(plural(summary.added.subscriptions, "subscription"));
    if (summary.added.sellers) addedParts.push(plural(summary.added.sellers, "seller"));
    if (summary.added.settings) addedParts.push("settings");

    const skippedTotal =
      summary.skipped.bags +
      summary.skipped.roasters +
      summary.skipped.origins +
      summary.skipped.tags +
      summary.skipped.freezes +
      summary.skipped.notes +
      summary.skipped.orders +
      summary.skipped.subscriptions +
      summary.skipped.sellers;

    const updated = summary.updated ? `updated ${plural(summary.updated, "bag")}` : "";

    if (!addedParts.length && !updated) {
      return skippedTotal > 0
        ? "Everything in this backup is already in your account. Nothing new was added."
        : "Backup restored.";
    }
    const list = new Intl.ListFormat("en-US").format(addedParts);
    const done = [addedParts.length ? `Restored ${list}` : "", updated].filter(Boolean).join(" and ");
    const skippedNote = skippedTotal > 0 ? " Everything else was left as it was." : "";
    return `${done.charAt(0).toUpperCase()}${done.slice(1)}.${skippedNote}`;
  }

  function resetSelection() {
    fileName = "";
    parsedData = null;
    review = null;
    error = "";
    doneMessage = "";
    if (fileInput) fileInput.value = "";
  }

  function toggleDrawer() {
    if (busy) return;
    open = !open;
    if (!open) {
      error = "";
    }
  }

  async function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    error = "";
    doneMessage = "";
    parsedData = null;
    review = null;
    fileName = file.name;

    if (file.size > MAX_BACKUP_BYTES) {
      error = "This backup file is too large (maximum 5 MB).";
      input.value = "";
      const shouldRestore =
        open &&
        (!document.activeElement || document.activeElement === document.body || drawerEl?.contains(document.activeElement));
      if (shouldRestore) await restoreFocus(() => chooseButton, () => toggleBtn);
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      error = "Couldn't read the selected file.";
      input.value = "";
      const shouldRestore =
        open &&
        (!document.activeElement || document.activeElement === document.body || drawerEl?.contains(document.activeElement));
      if (shouldRestore) await restoreFocus(() => chooseButton, () => toggleBtn);
      return;
    }

    const result = inspectBackupText(text);
    if (!result.ok) {
      error = result.error;
      input.value = "";
      const shouldRestore =
        open &&
        (!document.activeElement || document.activeElement === document.body || drawerEl?.contains(document.activeElement));
      if (shouldRestore) await restoreFocus(() => chooseButton, () => toggleBtn);
      return;
    }

    parsedData = result.raw;
    // The same file can be picked again after going back.
    input.value = "";
    await loadReview();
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
        body: JSON.stringify({ backup: parsedData, ...extra }),
      });
    } catch {
      return { error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } };
    }

    if (!res.ok) {
      return {
        error: await parseApiError(res, {
          forbidden: "Sign in again to restore a backup.",
          payloadTooLarge: "This backup file is too large (maximum 5 MB).",
          badRequest: "This backup file couldn't be restored.",
          fallback: "Couldn't restore your backup right now. Try again in a moment.",
        }),
      };
    }

    const body = (await res.json().catch(() => null)) as Reply | null;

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
      review = {
        plan: outcome.data.plan,
        reviewed: outcome.data.reviewed,
        draft: createRestoreReviewDraft(outcome.data.plan),
      };
    } else {
      review = null;
      error = outcome.error?.message ?? "Couldn't read this backup right now. Try again in a moment.";
      const shouldRestore =
        open &&
        (!document.activeElement || document.activeElement === document.body || drawerEl?.contains(document.activeElement));
      if (shouldRestore) await restoreFocus(() => chooseButton, () => toggleBtn);
    }
  }

  async function leaveReview() {
    resetSelection();
    await restoreFocus(() => chooseButton, () => toggleBtn);
  }

  function finish(summary: RestoreSummary) {
    doneMessage = formatCompletion(summary);
    parsedData = null;
    review = null;
    if (fileInput) fileInput.value = "";
    onRestored?.();
    void tick().then(() => viewLink?.focus());
  }

  async function mergeReviewed(choices: RestoreChoices) {
    const reviewed = review?.reviewed;
    busy = true;
    error = "";
    const outcome = await withRecentSignIn(() => postRestore({ choices, reviewed }));
    busy = false;
    if (!outcome) return;
    if (outcome.data?.summary) return finish(outcome.data.summary);
    // The account moved on, so the list is read again before anything is applied.
    if (outcome.error?.code === "REVIEW_STALE") {
      await loadReview();
      if (review) error = outcome.error.message;
      return;
    }
    error = outcome.error?.message ?? "";
  }
</script>

<div class="settings-row settings-row-wrap">
  <div class="settings-row-text">
    <span class="settings-row-title">Restore from backup</span>
    <span class="settings-row-hint">
      {#if !open && review}
        Review in progress{fileName ? ` for ${fileName}` : ""}. Reopen to finish or cancel.
      {:else}
        Import an Off Roast JSON backup file into your account.
      {/if}
    </span>
  </div>
  <div class="settings-row-control">
    <button
      bind:this={toggleBtn}
      class="btn btn-quiet"
      type="button"
      disabled={busy}
      aria-expanded={open}
      aria-controls={open ? "restore-drawer" : undefined}
      onclick={toggleDrawer}
    >
      {open ? "Close" : review ? "Resume review" : "Restore"}
      <Icon name={open ? "caret-up" : "caret-down"} size={14} />
    </button>
  </div>
</div>

{#if open}
  <div
    bind:this={drawerEl}
    id="restore-drawer"
    class="grid grid-cols-[minmax(0,1fr)] gap-5 border-t border-line bg-sunken/50 px-4 py-5 sm:px-5"
  >
    <input
      bind:this={fileInput}
      type="file"
      accept=".json,application/json"
      hidden
      disabled={busy}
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
          <button class="btn btn-quiet btn-small" type="button" disabled={busy} onclick={() => fileInput?.click()}>Restore another</button>
          <a bind:this={viewLink} class="btn btn-small" href="/">View your bags</a>
        </div>
      </div>
    {:else if review}
      <p class="m-0 truncate text-label text-muted">{fileName}</p>
      {#key review}
        <RestoreReview plan={review.plan} draft={review.draft} {busy} {error} onMerge={mergeReviewed} onBack={leaveReview} />
      {/key}
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="grid gap-1">
          <span class="text-ui text-ink">Select an Off Roast JSON backup file</span>
          <span class="text-label text-muted">Full or partial exports up to 5 MB. You review every change before anything is saved. Bag photos aren’t in the file.</span>
        </div>
        <button bind:this={chooseButton} class="btn btn-quiet" type="button" disabled={busy} onclick={() => fileInput?.click()}>
          <Icon name="box-arrow-up" size={16} />
          {busy ? "Reading…" : "Choose JSON file"}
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
