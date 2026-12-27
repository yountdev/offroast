<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount, tick, untrack } from "svelte";
  import { refresh } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity";
  import { queueToast, showToast } from "../../lib/toast";
  import LiveStatus from "../LiveStatus.svelte";

  let { email, timeZone }: { email: string; timeZone: string } = $props();

  let step = $state<"idle" | "address" | "code">("idle");
  let address = $state("");
  let code = $state("");
  let busy = $state(false);
  let error = $state("");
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
    await tick();
    (next === "idle" ? trigger : input)?.focus();
  }

  async function sendCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = "";
    const result = await withRecentSignIn(
      () => actions.account.requestEmailChange({ email: address }),
      () => input ?? trigger,
    );
    busy = false;
    if (!result) return;
    if (result.error) return void (error = result.error.message);
    code = "";
    await show("code");
  }

  async function confirmCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = "";
    const result = await actions.account.confirmEmailChange({ code });
    busy = false;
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
            <input
              bind:this={input}
              bind:value={address}
              class="field"
              type="email"
              autocomplete="email"
              maxlength="254"
              required
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? "profile-email-error" : undefined}
              oninput={() => {
                if (error) error = "";
              }}
            />
            <small>We’ll send a code there. Changing it signs out your other devices.</small>
          </label>
        {:else}
          <label class="stack">Code sent to {address}
            <input
              bind:this={input}
              bind:value={code}
              class="field"
              autocomplete="one-time-code"
              autocapitalize="characters"
              spellcheck="false"
              maxlength="20"
              required
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? "profile-email-error" : undefined}
              oninput={() => {
                if (error) error = "";
              }}
            />
            <small>It expires in 10 minutes. Check spam if it isn’t there.</small>
          </label>
        {/if}
        <div class="flex flex-wrap gap-2">
          <button class="btn" type="submit" disabled={busy}>
            {step === "address" ? (busy ? "Sending…" : "Send code") : busy ? "Checking…" : "Change email"}
          </button>
          {#if step === "code"}<button class="btn btn-quiet" type="button" disabled={busy} onclick={() => show("address")}>Use another address</button>{/if}
          <button class="btn btn-quiet" type="button" disabled={busy} onclick={() => show("idle")}>Cancel</button>
        </div>
      </form>
    {/if}
    <LiveStatus
      id="profile-email-error"
      message={error}
      politeness="alert"
      visibility={error ? "visible" : "sr-only"}
      class={error ? "block note note-error w-full text-ui" : ""}
    />
  </div>
  <div class="settings-row settings-row-wrap">
    <label class="settings-row-text" for="time-zone">
      <span class="settings-row-title">Time zone</span>
      <span class="settings-row-hint">Sets when a new day of rest starts.</span>
    </label>
    <div class="settings-row-control max-w-full">
      <select
        id="time-zone"
        class="field field-small max-w-64"
        value={zone}
        disabled={savingZone}
        aria-invalid={zoneError ? "true" : undefined}
        aria-describedby={zoneError ? "time-zone-error" : undefined}
        onchange={saveZone}
      >
        {#each zones as z (z)}<option value={z}>{z.replaceAll("_", " ")}</option>{/each}
      </select>
    </div>
    <LiveStatus
      id="time-zone-error"
      message={zoneError}
      politeness="alert"
      visibility={zoneError ? "visible" : "sr-only"}
      class={zoneError ? "block note note-error w-full text-ui" : ""}
    />
  </div>
</div>
