<script lang="ts">
  import { actions } from "astro:actions";
  import { startAuthentication } from "@simplewebauthn/browser";
  import { onMount, tick } from "svelte";
  import { registerConfirm } from "../../lib/confirm-identity";
  import { restoreFocus } from "../../lib/focus";
  import LiveStatus from "../LiveStatus.svelte";

  let { email, hasPasskey }: { email: string; hasPasskey: boolean } = $props();

  let dialog = $state<HTMLDialogElement>();
  let codeInput = $state<HTMLInputElement>();
  let busy = $state<"passkey" | "send" | "code" | null>(null);
  let codeSent = $state(false);
  let code = $state("");
  let error = $state("");
  let settle: ((ok: boolean) => void) | null = null;
  let opener: HTMLElement | null = null;

  onMount(() =>
    registerConfirm(() => {
      settle?.(false);
      opener =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
      codeSent = false;
      code = error = "";
      busy = null;
      dialog?.showModal();
      return new Promise((resolve) => (settle = resolve));
    }),
  );

  function finish(ok: boolean) {
    const done = settle;
    settle = null;
    const returnFocusTo = opener;
    opener = null;
    if (dialog?.open) dialog.close();
    done?.(ok);
    if (!ok && returnFocusTo) void restoreFocus(returnFocusTo);
  }

  async function usePasskey() {
    busy = "passkey";
    error = "";
    try {
      const options = await actions.auth.signInOptions();
      if (options.error) throw new Error(options.error.message);
      const response = await startAuthentication({ optionsJSON: options.data });
      const result = await actions.auth.confirm({ response });
      if (result.error) throw new Error(result.error.message);
      finish(true);
    } catch (err) {
      const canceled = err instanceof Error && err.name === "NotAllowedError";
      if (!canceled) error = err instanceof Error ? err.message : "That passkey didn’t work.";
    } finally {
      busy = null;
    }
  }

  async function sendCode() {
    busy = "send";
    error = "";
    const result = await actions.auth.sendConfirmCode();
    busy = null;
    if (result.error) return void (error = result.error.message);
    codeSent = true;
    await tick();
    codeInput?.focus();
  }

  async function submitCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "code";
    error = "";
    const result = await actions.auth.confirmCode({ code });
    busy = null;
    if (result.error) return void (error = result.error.message);
    finish(true);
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
      <div class="flex flex-wrap gap-2">
        <button class="btn" type="submit" disabled={busy !== null}>{busy === "code" ? "Checking…" : "Confirm"}</button>
        <button class="btn btn-quiet" type="button" onclick={() => finish(false)}>Cancel</button>
      </div>
    </form>
  {:else}
    <p class="mt-0 mb-4 text-ui text-muted">You last signed in more than 15 minutes ago.</p>
    <div class="grid gap-2">
      {#if hasPasskey}
        <button class="btn" type="button" disabled={busy !== null} onclick={usePasskey}>{busy === "passkey" ? "Waiting for your device…" : "Use a passkey"}</button>
      {/if}
      <button class={hasPasskey ? "btn btn-quiet" : "btn"} type="button" disabled={busy !== null} onclick={sendCode}>{busy === "send" ? "Sending…" : "Email me a code"}</button>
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
