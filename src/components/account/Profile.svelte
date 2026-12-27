<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount, tick, untrack } from "svelte";
  import { refresh } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity";
  import { queueToast, showToast } from "../../lib/toast";

  let { email, timeZone }: { email: string; timeZone: string } = $props();

  let step = $state<"idle" | "address" | "code">("idle");
  let address = $state("");
  let code = $state("");
  let busy = $state<"send" | "confirm" | null>(null);
  let error = $state("");
  let status = $state("");
  let zoneError = $state("");
  let zone = $state(untrack(() => timeZone));
  let savingZone = $state(false);
  let zones = $state<string[]>(untrack(() => [timeZone]));
  let input = $state<HTMLInputElement>();
  let trigger = $state<HTMLButtonElement>();

  onMount(() => {
    zones = [...new Set([...Intl.supportedValuesOf("timeZone"), timeZone])].sort();
  });

  async function show(next: typeof step) {
    step = next;
    error = "";
    status = "";
    await tick();
    (next === "idle" ? trigger : input)?.focus();
  }

  async function sendCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "send";
    error = "";
    status = "";
    const result = await withRecentSignIn(() => actions.account.requestEmailChange({ email: address }));
    busy = null;
    if (!result) return;
    if (result.error) return void (error = result.error.message);
    code = "";
    await show("code");
  }

  async function resendCode() {
    busy = "send";
    error = "";
    status = "";
    const result = await withRecentSignIn(() => actions.account.requestEmailChange({ email: address }));
    busy = null;
    if (!result) return;
    if (result.error) return void (error = result.error.message);
    code = "";
    status = "Sent a new code.";
    await tick();
    input?.focus();
  }

  async function confirmCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "confirm";
    error = "";
    status = "";
    const result = await actions.account.confirmEmailChange({ code });
    busy = null;
    if (result.error) return void (error = result.error.message);
    queueToast({ message: "Email changed", description: "Your other devices were signed out." });
    refresh();
  }

  async function saveZone(event: Event & { currentTarget: HTMLSelectElement }) {
    const next = event.currentTarget.value;
    const previous = zone;
    zone = next;
    zoneError = "";
    savingZone = true;
    const result = await actions.account.setTimeZone({ timeZone: next });
    savingZone = false;
    if (result.error) {
      zone = previous;
      zoneError = result.error.message;
      return;
    }
    showToast("Time zone saved");
  }
</script>

<div class="settings-panel">
  <div class="settings-row settings-row-wrap">
    {#if step === "idle"}
      <div class="settings-row-text">
        <span class="settings-row-title">Email</span>
        <span class="settings-row-hint break-all">{email}</span>
      </div>
      <div class="settings-row-control">
        <button bind:this={trigger} type="button" class="btn btn-quiet" onclick={() => show("address")}>Change email</button>
      </div>
    {:else}
      <form class="grid w-full gap-3" onsubmit={step === "address" ? sendCode : confirmCode}>
        {#if step === "address"}
          <label class="stack">New email
            <input bind:this={input} bind:value={address} class="field" type="email" autocomplete="email" maxlength="254" required />
            <small>We’ll send a code there. Changing it signs out your other devices.</small>
          </label>
        {:else}
          <label class="stack">Code sent to {address}
            <input bind:this={input} bind:value={code} class="field" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" aria-invalid={error ? "true" : undefined} required />
            <small>It expires in 10 minutes. Check spam if it isn’t there.</small>
          </label>
        {/if}
        {#if status}<p class="note text-ui text-muted" role="status">{status}</p>{/if}
        {#if error}<p class="note note-error text-ui" role="alert">{error}</p>{/if}
        <div class="flex flex-wrap gap-2">
          <button class="btn" type="submit" disabled={busy !== null}>
            {step === "address" ? (busy === "send" ? "Sending…" : "Send code") : busy === "confirm" ? "Checking…" : "Change email"}
          </button>
          {#if step === "code"}
            <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={resendCode}>{busy === "send" ? "Sending…" : "Send a new code"}</button>
            <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={() => show("address")}>Use another address</button>
          {/if}
          <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={() => show("idle")}>Cancel</button>
        </div>
      </form>
    {/if}
  </div>
  <div class="settings-row settings-row-wrap">
    <label class="settings-row-text" for="time-zone">
      <span class="settings-row-title">Time zone</span>
      <span class="settings-row-hint">Sets when a new day of rest starts.</span>
    </label>
    <div class="settings-row-control max-w-full">
      <select id="time-zone" class="field field-small max-w-64" value={zone} disabled={savingZone} onchange={saveZone}>
        {#each zones as z (z)}<option value={z}>{z.replaceAll("_", " ")}</option>{/each}
      </select>
    </div>
    {#if zoneError}<p class="note note-error w-full text-ui" role="alert">{zoneError}</p>{/if}
  </div>
</div>
