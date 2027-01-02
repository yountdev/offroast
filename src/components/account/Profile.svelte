<script lang="ts">
  import { tick } from "svelte";
  import { actions, onNavFailed, refresh } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity.svelte";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import DiscardConfirm from "../DiscardConfirm.svelte";
  import LiveStatus from "../LiveStatus.svelte";

  let { email }: { email: string } = $props();

  let step = $state<"idle" | "address" | "code">("idle");
  let address = $state("");
  let code = $state("");
  let pendingStep = $state<"idle" | "address" | null>(null);
  let allowUnload = $state(false);
  let busy = $state<"send" | "confirm" | null>(null);
  let confirmed = false;
  let error = $state("");
  let status = $state("");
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

  $effect(() =>
    onNavFailed(() => {
      if (busy !== null) return;
      allowUnload = false;
      if (confirmed) {
        confirmed = false;
        address = "";
        code = "";
        show("idle");
      }
    }),
  );

  function show(next: typeof step) {
    step = next;
    error = "";
    status = "";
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

  /** Buttons lose focus while they're disabled. */
  async function refocus(button: HTMLElement | null) {
    await tick();
    if (document.activeElement === document.body) button?.focus();
  }

  async function sendCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "send";
    error = "";
    status = "";
    try {
      const result = await withRecentSignIn(() => actions.account.requestEmailChange({ email: address }), () => input ?? trigger);
      if (result && !result.error) {
        code = "";
        return show("code");
      }
      if (result?.error) error = result.error.message;
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = null;
    }
    await refocus(event.submitter);
  }

  async function resendCode(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    busy = "send";
    error = "";
    status = "";
    try {
      const result = await withRecentSignIn(() => actions.account.requestEmailChange({ email: address }), () => input ?? trigger);
      if (result && !result.error) {
        code = "";
        status = "Sent a new code.";
        return void focusAfterTick(() => input);
      }
      if (result?.error) error = result.error.message;
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = null;
    }
    await refocus(button);
  }

  async function confirmCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "confirm";
    error = "";
    status = "";
    try {
      const result = await actions.account.confirmEmailChange({ code });
      if (!result.error) {
        confirmed = true;
        pendingStep = null;
        allowUnload = true;
        queueToast({ message: "Email changed", description: "Your other devices were signed out." });
        return refresh();
      }
      error = result.error.message;
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = null;
    }
    await refocus(event.submitter);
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
        {#if status}<p class="note text-ui text-muted" role="status">{status}</p>{/if}
        {#if pendingStep}
          <DiscardConfirm
            labelId="profile-discard-label"
            message={step === "code" ? "Discard this verification code?" : "Discard unsaved changes?"}
            disabled={busy !== null}
            onDiscard={confirmDiscard}
            onKeepEditing={dismissDiscard}
            bind:keepEditingBtn
          />
        {:else}
          <div class="flex flex-wrap gap-2">
            <button class="btn" type="submit" disabled={busy !== null}>
              {step === "address" ? (busy === "send" ? "Sending…" : "Send code") : busy === "confirm" ? "Checking…" : "Change email"}
            </button>
            {#if step === "code"}
              <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={resendCode}>{busy === "send" ? "Sending…" : "Send a new code"}</button>
              <button bind:this={anotherAddressBtn} class="btn btn-quiet" type="button" disabled={busy !== null} onclick={() => requestStep("address")}>Use another address</button>
            {/if}
            <button bind:this={cancelBtn} class="btn btn-quiet" type="button" disabled={busy !== null} onclick={() => requestStep("idle")}>Cancel</button>
          </div>
        {/if}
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
</div>
