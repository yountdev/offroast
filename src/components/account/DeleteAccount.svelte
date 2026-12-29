<script lang="ts">
  import { tick } from "svelte";
  import { rememberAccountDeleted } from "../../lib/account-deleted";
  import { actions } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity.svelte";
  import { clearNoteDrafts } from "../../lib/note-drafts";
  import { forgetPasskeyRenames } from "../../lib/passkey-names";
  import LiveStatus from "../LiveStatus.svelte";

  let { email }: { email: string } = $props();
  let open = $state(false);
  let typed = $state("");
  let busy = $state(false);
  let error = $state("");
  let input = $state<HTMLInputElement>();
  let trigger = $state<HTMLButtonElement>();
  const matches = $derived(typed.trim().toLowerCase() === email.toLowerCase());

  async function show(next: boolean) {
    open = next;
    typed = error = "";
    await tick();
    (next ? input : trigger)?.focus();
  }

  async function remove(event: SubmitEvent) {
    event.preventDefault();
    if (!matches) return;
    busy = true;
    error = "";
    try {
      const result = await withRecentSignIn(
        () => actions.account.delete({ email: typed }),
        () => input ?? trigger,
      );
      if (result?.data) {
        clearNoteDrafts();
        forgetPasskeyRenames();
        if (result.data.deletingAt) rememberAccountDeleted(result.data.deletingAt, result.data.timeZone);
        return location.replace("/account-deleted");
      }
      if (result?.error) error = result.error.message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="settings-panel">
  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Delete account</span>
      <span class="settings-row-hint">Signs you out everywhere and sends a confirmation email. After 7 days, your bags, photos and settings are deleted. Sign in before then to keep the account.</span>
    </div>
    {#if open}
      <form class="grid w-full gap-3" onsubmit={remove}>
        <label class="stack">Type {email} to confirm
          <input
            bind:this={input}
            bind:value={typed}
            class="field"
            type="email"
            autocomplete="off"
            spellcheck="false"
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "delete-account-error" : undefined}
            oninput={() => {
              if (error) error = "";
            }}
          />
        </label>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-danger" type="submit" disabled={busy || !matches}>{busy ? "Deleting…" : "Delete my account"}</button>
          <button class="btn btn-quiet" type="button" disabled={busy} onclick={() => show(false)}>Keep account</button>
        </div>
      </form>
    {:else}
      <div class="settings-row-control">
        <button bind:this={trigger} type="button" class="btn btn-danger" onclick={() => show(true)}>Delete account</button>
      </div>
    {/if}
    <LiveStatus
      id="delete-account-error"
      message={error}
      politeness="alert"
      visibility={error ? "visible" : "sr-only"}
      class={error ? "block note note-error w-full text-ui" : ""}
    />
  </div>
</div>
