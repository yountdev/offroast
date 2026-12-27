<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount, tick, untrack } from "svelte";
  import FieldStatus from "../FieldStatus.svelte";
  import { refresh } from "../../lib/client";
  import { withRecentSignIn } from "../../lib/confirm-identity";
  import { focusAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast } from "../../lib/toast";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import LiveStatus from "../LiveStatus.svelte";

  let { email, timeZone }: { email: string; timeZone: string } = $props();

  let step = $state<"idle" | "address" | "code">("idle");
  let address = $state("");
  let code = $state("");
  let pendingStep = $state<"idle" | "address" | null>(null);
  let allowUnload = $state(false);
  let busy = $state<"send" | "confirm" | null>(null);
  let error = $state("");
  let status = $state("");
  let zoneError = $state("");
  let zone = $state(untrack(() => timeZone));
  let zoneStatus = $state<"idle" | "saving" | "saved" | "error">("idle");
  let zoneTimer: ReturnType<typeof setTimeout> | undefined;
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

  $effect(() => () => clearTimeout(zoneTimer));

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

  async function saveZone(event: Event & { currentTarget: HTMLSelectElement }) {
    if (zoneStatus === "saving") return;
    const next = event.currentTarget.value;
    const previous = zone;
    clearTimeout(zoneTimer);
    zone = next;
    zoneError = "";
    zoneStatus = "saving";
    try {
      const result = await actions.account.setTimeZone({ timeZone: next });
      if (result.error) {
        zone = previous;
        zoneError = result.error.message;
        zoneStatus = "error";
        return;
      }
    } catch (err) {
      zone = previous;
      zoneError = err instanceof Error ? err.message : "Couldn’t save.";
      zoneStatus = "error";
      return;
    }
    zoneStatus = "saved";
    zoneTimer = setTimeout(() => {
      if (zoneStatus === "saved") zoneStatus = "idle";
    }, 2000);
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
            <button type="button" class="btn btn-small btn-danger" disabled={busy !== null} onclick={confirmDiscard}>Discard</button>
            <button bind:this={keepEditingBtn} type="button" class="btn btn-small btn-quiet" disabled={busy !== null} onclick={dismissDiscard}>Keep editing</button>
          </div>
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
  <div class="settings-row settings-row-wrap">
    <label class="settings-row-text" for="time-zone">
      <span class="settings-row-title">Time zone</span>
      <span class="settings-row-hint">Sets when a new day of rest starts.</span>
    </label>
    <div class="settings-row-control max-w-full">
      <FieldStatus status={zoneStatus} inline />
      <select
        id="time-zone"
        class="field max-w-64"
        value={zone}
        disabled={zoneStatus === "saving"}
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
