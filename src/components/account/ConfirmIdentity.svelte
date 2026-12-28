<script lang="ts">
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount, tick, untrack } from "svelte";
  import { actions } from "../../lib/client";
  import { hasPasskeyStore, registerConfirm, setHasPasskey } from "../../lib/confirm-identity";
  import { passkeyErrorMessage } from "../../lib/passkey-error";
  import { restoreFocus } from "../../lib/focus";
  import LiveStatus from "../LiveStatus.svelte";

  let { email, hasPasskey }: { email: string; hasPasskey: boolean } = $props();

  let dialog = $state<HTMLDialogElement>();
  let codeInput = $state<HTMLInputElement>();
  let busy = $state<"passkey" | "send" | "code" | null>(null);
  let supported = $state(true);
  let passkeyAvailable = $state(untrack(() => hasPasskey));
  let codeSent = $state(false);
  let code = $state("");
  let error = $state("");
  let status = $state("");
  let settle: ((ok: boolean) => void) | null = null;
  let opener: HTMLElement | null = null;

  const canUsePasskey = $derived(passkeyAvailable && supported);

  onMount(() => {
    supported = browserSupportsWebAuthn();
    setHasPasskey(hasPasskey);
    const unsubscribePasskey = hasPasskeyStore.subscribe((value) => {
      passkeyAvailable = value;
    });
    const unregisterConfirm = registerConfirm(() => {
      settle?.(false);
      opener =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
      codeSent = false;
      code = error = status = "";
      busy = null;
      dialog?.showModal();
      return new Promise((resolve) => (settle = resolve));
    });
    return () => {
      unsubscribePasskey();
      unregisterConfirm();
    };
  });

  function finish(ok: boolean) {
    const done = settle;
    settle = null;
    const returnFocusTo = opener;
    opener = null;
    if (dialog?.open) dialog.close();
    done?.(ok);
    if (!ok && returnFocusTo) void restoreFocus(returnFocusTo);
  }

  /** Buttons lose focus while they're disabled. */
  async function refocus(button: HTMLElement | null) {
    await tick();
    const lost = document.activeElement === document.body || document.activeElement === dialog;
    if (dialog?.open && lost) button?.focus();
  }

  async function usePasskey(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    busy = "passkey";
    error = "";
    status = "";
    try {
      const options = await actions.auth.signInOptions();
      if (options.error) return void (error = options.error.message);
      const response = await startAuthentication({ optionsJSON: options.data });
      const result = await actions.auth.confirm({ response });
      if (result.error) return void (error = result.error.message);
      finish(true);
    } catch (err) {
      error = passkeyErrorMessage(err, "confirm");
    } finally {
      busy = null;
      void refocus(button);
    }
  }

  async function sendCode(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    const resending = codeSent;
    busy = "send";
    error = "";
    status = "";
    try {
      const result = await actions.auth.sendConfirmCode();
      if (!result.error) {
        code = "";
        codeSent = true;
        if (resending) status = "Sent a new code.";
        busy = null;
        await tick();
        return codeInput?.focus();
      }
      error = result.error.message;
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = null;
    }
    await refocus(button);
  }

  async function submitCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "code";
    error = "";
    status = "";
    try {
      const result = await actions.auth.confirmCode({ code });
      if (!result.error) return finish(true);
      error = result.error.message;
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = null;
    }
    await refocus(event.submitter);
  }
</script>

<dialog
  bind:this={dialog}
  class="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-md border border-line bg-surface p-5 font-ui text-ink shadow-float backdrop:bg-ink/40 sm:p-6"
  aria-labelledby="confirm-identity-title"
  onclose={() => finish(false)}
>
  <h2 id="confirm-identity-title" class="mt-0 mb-1 text-card">Confirm it’s you</h2>
  {#if codeSent}
    <form class="grid gap-3" onsubmit={submitCode}>
      <label class="stack">
        Code sent to {email}
        <input
          bind:this={codeInput}
          bind:value={code}
          class="field"
          autocomplete="one-time-code"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="20"
          required
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "confirm-identity-error" : undefined}
          oninput={() => {
            if (error) error = "";
          }}
        />
      </label>
      {#if status}<p class="note text-ui text-muted" role="status">{status}</p>{/if}
      <div class="flex flex-wrap gap-2">
        <button class="btn" type="submit" disabled={busy !== null}>{busy === "code" ? "Checking…" : "Confirm"}</button>
        <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={sendCode}>{busy === "send" ? "Sending…" : "Send a new code"}</button>
        {#if canUsePasskey}
          <button class="btn btn-quiet" type="button" disabled={busy !== null} onclick={usePasskey}>{busy === "passkey" ? "Waiting for your device…" : "Use a passkey"}</button>
        {/if}
        <button class="btn btn-quiet" type="button" onclick={() => finish(false)}>Cancel</button>
      </div>
    </form>
  {:else}
    <p class="mt-0 mb-4 text-ui text-muted">You last signed in more than 15 minutes ago.</p>
    <div class="grid gap-2">
      {#if canUsePasskey}
        <button class="btn" type="button" disabled={busy !== null} onclick={usePasskey}>{busy === "passkey" ? "Waiting for your device…" : "Use a passkey"}</button>
      {/if}
      <button class={canUsePasskey ? "btn btn-quiet" : "btn"} type="button" disabled={busy !== null} onclick={sendCode}>{busy === "send" ? "Sending…" : "Email me a code"}</button>
      <button class="btn btn-quiet" type="button" onclick={() => finish(false)}>Cancel</button>
    </div>
  {/if}
  <LiveStatus
    id="confirm-identity-error"
    message={error}
    politeness="alert"
    visibility={error ? "visible" : "sr-only"}
    class={error ? "block note note-error mt-3 text-ui" : ""}
  />
</dialog>
