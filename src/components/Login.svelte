<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount, tick, type Snippet } from "svelte";
  import { passkeyErrorMessage } from "../lib/passkey-error";

  let { children }: { children?: Snippet } = $props();

  let supported = $state(true);
  let busy = $state<"passkey" | "email" | "code" | null>(null);
  let error = $state("");
  let emailError = $state("");
  let sent = $state(false);
  let confirmation: HTMLParagraphElement;

  onMount(() => {
    supported = browserSupportsWebAuthn();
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
    const result = await actions.auth.requestEmailLink(new FormData(form));
    busy = null;
    if (result.error) error = result.error.message;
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
    const result = await actions.auth.redeemEmailCode({ code });
    busy = null;
    if (result.error) error = result.error.message;
    else window.location.assign("/");
  }
</script>

<div class="card rounded-xl p-5 sm:p-6">
  <div class="mb-5">
    {#if children}
      {@render children()}
    {/if}
    <h1 class="mt-4 text-2xl font-semibold tracking-tight">Sign in</h1>
    <p class="muted mt-1 text-sm">Private preview for existing accounts</p>
  </div>

  {#if supported}
    <button class="btn w-full" onclick={signInWithPasskey} disabled={busy !== null}>
      {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
    </button>
    {#if !sent}
      <p class="muted my-4 text-center text-sm">or</p>
    {/if}
  {:else}
    <p class="muted mb-4 text-sm">This browser doesn’t support passkeys. Use an email link to sign in.</p>
  {/if}

  {#if sent}
    <p class="note mt-4" tabindex="-1" bind:this={confirmation}>If that address has access, you’ll get a sign-in link by email. It works once and expires in 15 minutes.</p>
    <form method="post" class="mt-5 grid gap-2" onsubmit={useCode}>
      <label class="muted text-sm" for="code">Opened the link in another browser? Enter the code shown there.</label>
      <input
        class="field px-3 font-ui text-xl tracking-[0.15em] uppercase"
        id="code"
        name="code"
        autocomplete="one-time-code"
        autocapitalize="characters"
        autocorrect="off"
        spellcheck="false"
        maxlength="12"
        required
      />
      <button class="btn mt-1 w-full" type="submit" disabled={busy !== null}>
        {busy === "code" ? "Checking…" : "Sign in with code"}
      </button>
    </form>
  {:else}
    <form method="post" class="grid gap-2" onsubmit={sendLink} novalidate>
      <label class="muted text-sm" for="email">Email</label>
      <input
        class="field px-3"
        id="email"
        name="email"
        type="email"
        autocomplete="email"
        required
        aria-invalid={emailError ? "true" : undefined}
        aria-describedby={emailError ? "email-error" : undefined}
        oninput={() => (emailError = "")}
      />
      {#if emailError}<p class="note note-error" id="email-error">{emailError}</p>{/if}
      <button class="btn btn-quiet mt-1 w-full" type="submit" disabled={busy !== null}>
        {busy === "email" ? "Sending…" : "Email me a link"}
      </button>
    </form>
  {/if}

  {#if error}
    <p class="note note-error mt-4" role="alert">{error}</p>
  {/if}
</div>
