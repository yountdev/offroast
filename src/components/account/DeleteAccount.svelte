<script lang="ts">
  import { actions } from "astro:actions";
  import { tick } from "svelte";
  import { withRecentSignIn } from "../../lib/confirm-identity";
  import { clearNoteDrafts } from "../../lib/note-drafts";
  import { forgetPasskeyRenames } from "../../lib/passkey-names";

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
    const result = await withRecentSignIn(() => actions.account.delete({ email: typed }));
    if (result?.data) {
      clearNoteDrafts();
      forgetPasskeyRenames();
      return location.replace("/login");
    }
    busy = false;
    if (result?.error) error = result.error.message;
  }
</script>

<div class="settings-panel">
  <div class="settings-row settings-row-wrap">
    <div class="settings-row-text">
      <span class="settings-row-title">Delete account</span>
      <span class="settings-row-hint">Signs you out everywhere. After 7 days, your bags, photos and settings are deleted. Sign in before then to keep the account.</span>
    </div>
    {#if open}
      <form class="grid w-full gap-3" onsubmit={remove}>
        <label class="stack">Type {email} to confirm
          <input bind:this={input} bind:value={typed} class="field" type="email" autocomplete="off" spellcheck="false" />
        </label>
        {#if error}<p class="note note-error text-ui" role="alert">{error}</p>{/if}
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
  </div>
</div>
