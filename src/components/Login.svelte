<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount, tick, type Snippet } from "svelte";
  import { passkeyErrorMessage } from "../lib/passkey-error";
  import { mountTurnstile } from "../lib/turnstile";

  let { children, siteKey }: { children?: Snippet; siteKey?: string } = $props();

  let supported = $state(true);
  let busy = $state<"passkey" | "email" | "code" | null>(null);
  let error = $state("");
  let emailError = $state("");
  let sent = $state(false);
  let confirmation: HTMLParagraphElement;
  let checkSlot: HTMLDivElement;
  let check: ReturnType<typeof mountTurnstile> | undefined;

  onMount(() => {
    supported = browserSupportsWebAuthn();
    if (siteKey) check = mountTurnstile(checkSlot, siteKey);
  });

  async function signInWithPasskey() {
    busy = "passkey";
    error = "";
    try {
      const options = await actions.auth.signInOptions();
      if (options.error) return void (error = options.error.message);
      const response = await startAuthentication({ optionsJSON: options.data });
      const result = await actions.auth.signIn({ response });
      if (result.error) return void (error = result.error.message);
      window.location.assign("/");
    } catch (err) {
      error = passkeyErrorMessage(err);
    } finally {
      busy = null;
    }
  }

  async function sendLink(event: SubmitEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const email = form.elements.namedItem("email") as HTMLInputElement;
    error = "";
    emailError = email.validity.valueMissing
      ? "Enter your email address."
      : email.validity.valid
        ? ""
        : "Enter a full email address, like name@example.com.";
    if (emailError) return email.focus();
    busy = "email";
    if (check && !(await check.ready())) {
      busy = null;
      check.reset();
      error = "The spam check didn’t load. Allow challenges.cloudflare.com if you block content, or use a passkey.";
      return;
    }
    const result = await actions.auth.requestEmailLink(new FormData(form));
    busy = null;
    if (result.error) {
      error = result.error.message;
      check?.reset();
    }
    else {
      sent = true;
      await tick();
      confirmation.focus();
    }
  }

  async function useCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "code";
    error = "";
    const code = String(new FormData(event.currentTarget as HTMLFormElement).get("code") ?? "");
    const result = await actions.auth.redeemEmailCode({ code, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    busy = null;
    if (result.error) error = result.error.message;
    else window.location.assign("/");
  }
</script>

<div class="card">
  <div class="mb-8">
    {#if children}
      {@render children()}
    {/if}
    <h1 class="page-title mt-8">Sign in</h1>
    <p class="muted mt-2">Private preview for existing accounts</p>
  </div>

  {#if supported}
    <button class="btn w-full" onclick={signInWithPasskey} disabled={busy !== null}>
      {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
    </button>
    {#if !sent}
      <div class="muted my-6 flex items-center gap-3 text-label" aria-hidden="true">
        <span class="h-px flex-1 bg-line"></span>or<span class="h-px flex-1 bg-line"></span>
      </div>
    {/if}
  {:else}
    <p class="muted mb-6">This browser doesn’t support passkeys. Use an email link to sign in.</p>
  {/if}

  {#if sent}
    <p class="note mt-6" tabindex="-1" bind:this={confirmation}>Check your email. If that address has an account, a sign-in link is on its way. It works once and expires in 15 minutes.</p>
    <form method="post" class="mt-6 grid gap-2" onsubmit={useCode}>
      <label class="muted text-ui leading-snug" for="code">Opened the link in another browser? Enter the code shown there.</label>
      <input
        class="field px-3 font-ui text-section tracking-[0.15em] uppercase"
        id="code"
        name="code"
        autocomplete="one-time-code"
        autocapitalize="characters"
        autocorrect="off"
        spellcheck="false"
        maxlength="12"
        required
      />
      <button class="btn mt-2 w-full" type="submit" disabled={busy !== null}>
        {busy === "code" ? "Checking…" : "Sign in with code"}
      </button>
    </form>
  {:else}
    <form method="post" class="grid gap-2" onsubmit={sendLink} novalidate>
      <label class="muted text-ui" for="email">Email</label>
      <input
        class="field px-3"
        id="email"
        name="email"
        type="email"
        autocomplete="email"
        placeholder="name@example.com"
        spellcheck="false"
        required
        aria-invalid={emailError ? "true" : undefined}
        aria-describedby={emailError ? "email-error" : undefined}
        oninput={() => (emailError = "")}
      />
      {#if emailError}<p class="note note-error" id="email-error">{emailError}</p>{/if}
      <div bind:this={checkSlot} class="empty:hidden"></div>
      <button class="btn btn-quiet mt-2 w-full" type="submit" disabled={busy !== null}>
        {busy === "email" ? "Sending…" : "Continue with email"}
      </button>
    </form>
  {/if}

  {#if error}
    <p class="note note-error mt-5" role="alert">{error}</p>
  {/if}
</div>
