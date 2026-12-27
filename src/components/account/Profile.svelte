<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount, untrack } from "svelte";
  import { refresh } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast, showToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";

  let { email, timeZone }: { email: string; timeZone: string } = $props();

  let step = $state<"idle" | "address" | "code">("idle");
  let address = $state("");
  let code = $state("");
  let pendingStep = $state<"idle" | "address" | null>(null);
  let allowUnload = $state(false);
  let busy = $state(false);
  let error = $state("");
  let zoneError = $state("");
  let zone = $state(untrack(() => timeZone));
  let savingZone = $state(false);
  let zones = $state<string[]>(untrack(() => [timeZone]));
  let input = $state<HTMLInputElement>();
  let trigger = $state<HTMLButtonElement>();
  let cancelBtn = $state<HTMLButtonElement>();
  let anotherAddressBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();

  const dirty = $derived((step === "address" && address.trim() !== "") || step === "code");

  $effect(() => {
    if (!dirty) pendingStep = null;
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload));

  onMount(() => {
    zones = [...new Set([...Intl.supportedValuesOf("timeZone"), timeZone])].sort();
  });

  function show(next: typeof step) {
    step = next;
    error = "";
    pendingStep = null;
    allowUnload = false;
    void focusAfterTick(() => (next === "idle" ? trigger : input));
  }

  function requestStep(next: "idle" | "address") {
    if (dirty) {
      pendingStep = next;
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    show(next);
  }

  function confirmDiscard() {
    const next = pendingStep;
    if (!next) return;
    pendingStep = null;
    if (next === "idle") {
      address = "";
      code = "";
    } else {
      code = "";
    }
    show(next);
  }

  function dismissDiscard() {
    const target = pendingStep;
    pendingStep = null;
    if (target === "address") {
      void restoreFocus(() => anotherAddressBtn, () => input);
    } else {
      void restoreFocus(() => cancelBtn, () => input);
    }
  }

  async function sendCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = "";
    const result = await withRecentSignIn(() => actions.account.requestEmailChange({ email: address }));
    busy = false;
    if (!result) return;
    if (result.error) return void (error = result.error.message);
    code = "";
    show("code");
  }

  async function confirmCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = "";
    const result = await actions.account.confirmEmailChange({ code });
    busy = false;
    if (result.error) return void (error = result.error.message);
    pendingStep = null;
    allowUnload = true;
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
            <input bind:this={input} bind:value={code} class="field" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" required />
            <small>It expires in 10 minutes. Check spam if it isn’t there.</small>
          </label>
        {/if}
        {#if error}<p class="note note-error text-ui" role="alert">{error}</p>{/if}
        {#if pendingStep}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            class="flex flex-wrap items-center gap-2 font-ui text-ui"
            role="group"
            aria-labelledby="profile-discard-label"
            onkeydown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                dismissDiscard();
              }
            }}
          >
            <span id="profile-discard-label" class="text-muted">
              {step === "code" ? "Discard this verification code?" : "Discard unsaved changes?"}
            </span>
            <button type="button" class="btn btn-small btn-danger" disabled={busy} onclick={confirmDiscard}>Discard</button>
            <button bind:this={keepEditingBtn} type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={dismissDiscard}>Keep editing</button>
          </div>
        {:else}
          <div class="flex flex-wrap gap-2">
            <button class="btn" type="submit" disabled={busy}>
              {step === "address" ? (busy ? "Sending…" : "Send code") : busy ? "Checking…" : "Change email"}
            </button>
            {#if step === "code"}<button bind:this={anotherAddressBtn} class="btn btn-quiet" type="button" disabled={busy} onclick={() => requestStep("address")}>Use another address</button>{/if}
            <button bind:this={cancelBtn} class="btn btn-quiet" type="button" disabled={busy} onclick={() => requestStep("idle")}>Cancel</button>
          </div>
        {/if}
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
