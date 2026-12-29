<script lang="ts">
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount, tick, untrack } from "svelte";
  import { actions } from "../lib/client";
  import { passkeyErrorMessage } from "../lib/passkey-error";
  import { queueToast } from "../lib/toast";
  import { mountTurnstile } from "../lib/turnstile";
  import LiveStatus from "./LiveStatus.svelte";
  import SignupPaused from "./SignupPaused.svelte";

  interface Props {
    siteKey?: string;
    /** Set on the sign-up page. */
    signup?: "invite" | "open";
    invite?: string;
    canSignUp?: boolean;
    /** The address sign-in emails come from. */
    sender: string;
  }
  let { siteKey, signup, invite: initialInvite = "", canSignUp = false, sender }: Props = $props();

  let invite = $state(untrack(() => initialInvite));
  let supported = $state(true);
  let busy = $state<"passkey" | "email" | "code" | null>(null);
  let error = $state("");
  let emailError = $state("");
  let inviteError = $state("");
  let codeError = $state("");
  let sent = $state(false);
  let sentTo = $state("");
  /** Set if sign-ups paused after the page loaded. */
  let pause = $state<{ until: string | null } | null>(null);
  let heading = $state<HTMLHeadingElement>();
  let emailField = $state<HTMLInputElement>();
  let checkSlot = $state<HTMLDivElement>();
  let check: ReturnType<typeof mountTurnstile> | undefined;

  onMount(() => {
    supported = browserSupportsWebAuthn();
    if (siteKey && checkSlot) check = mountTurnstile(checkSlot, siteKey);
    if (signup === "invite") {
      const hashInvite = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("invite");
      const queryInvite = new URLSearchParams(window.location.search).get("invite");
      const fromUrl = (hashInvite || queryInvite || "").trim().slice(0, 40);
      if (fromUrl) {
        invite = fromUrl;
        history.replaceState(null, "", window.location.pathname);
      }
    }
  });

  $effect(() => {
    if (!sent) return;
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel("offroast-auth");
      channel.onmessage = () => window.location.assign(signup ? "/welcome" : "/");
    } catch {
      // BroadcastChannel may be unavailable in restricted contexts.
    }
    return () => channel?.close();
  });

  /** Buttons lose focus while they're disabled. */
  async function refocus(button: HTMLElement | null) {
    await tick();
    if (document.activeElement === document.body) button?.focus();
  }

  async function changeEmail() {
    sent = false;
    error = "";
    codeError = "";
    check?.reset();
    await tick();
    emailField?.focus();
  }

  async function signInWithPasskey(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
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
      if (error) refocus(button);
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
    const code = form.elements.namedItem("invite") as HTMLInputElement | null;
    inviteError = code && !code.value.trim() ? "Enter your invite code." : "";
    if (emailError) return email.focus();
    if (inviteError) return code!.focus();
    busy = "email";
    let failed = false;
    try {
      if (check && !(await check.ready())) {
        check.reset();
        error = "The spam check didn’t load. Allow challenges.cloudflare.com if you block content, then try again.";
        failed = true;
        return;
      }
      const result = await actions.auth.requestEmailLink(new FormData(form));
      if (result.error) {
        error = result.error.message;
        check?.reset();
        failed = true;
      } else if (!result.data.sent) {
        pause = { until: result.data.until };
      } else {
        sentTo = email.value;
        sent = true;
        await tick();
        heading?.focus();
      }
    } finally {
      busy = null;
      if (failed) void refocus(event.submitter);
    }
  }

  async function useCode(event: SubmitEvent) {
    event.preventDefault();
    busy = "code";
    error = "";
    codeError = "";
    try {
      const code = String(new FormData(event.currentTarget as HTMLFormElement).get("code") ?? "");
      const result = await actions.auth.redeemEmailCode({ code, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (result.error) {
        codeError = result.error.message;
        return;
      }
      if (result.data.suggestPasskey && browserSupportsWebAuthn()) {
        queueToast({
          id: "suggest-passkey",
          message: "Signed in",
          description: "Skip the email next time.",
          tone: "default",
          link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
        });
      }
      window.location.assign(result.data.isNew ? "/welcome" : "/");
    } finally {
      busy = null;
      if (codeError) void refocus(event.submitter);
    }
  }
</script>

{#if pause}
<SignupPaused until={pause.until} invited={signup === "invite"} focus />
{:else}
<div class="card">
  <div class="mb-6">
    <h1 class="page-title focus:outline-none" tabindex="-1" bind:this={heading}>{sent ? "Check your email" : signup ? "Create an account" : "Sign in"}</h1>
    {#if signup && !sent}<p class="muted mt-2">We’ll email you a link to finish. No password needed.</p>{/if}
  </div>

  {#if signup || sent}
    <!-- Passkeys are added after the account exists. -->
  {:else if supported}
    <button class="btn w-full" onclick={signInWithPasskey} disabled={busy !== null}>
      {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
    </button>
    <div class="muted my-6 flex items-center gap-3 text-label" aria-hidden="true">
      <span class="h-px flex-1 bg-line"></span>or<span class="h-px flex-1 bg-line"></span>
    </div>
  {:else}
    <p class="muted mb-6">This browser doesn’t support passkeys. Use an email link to sign in.</p>
  {/if}

  {#if sent}
    <p>
      {#if signup === "invite"}If your invite code is valid, a link is on its way to <strong class="font-semibold wrap-anywhere">{sentTo}</strong>.{:else if signup}A link to finish is on its way to <strong class="font-semibold wrap-anywhere">{sentTo}</strong>.{:else}If <strong class="font-semibold wrap-anywhere">{sentTo}</strong> has an account, a sign-in link is on its way.{/if}
      It works once and expires in 15 minutes.
    </p>
    <p class="muted mt-3 text-ui">The email comes from <span class="wrap-break-word">{sender}</span>. If you don’t see it in a minute, check your spam or junk folder and mark it “Not spam”. If you asked more than once, use the newest email.</p>
    <form method="post" class="mt-6 grid gap-2" onsubmit={useCode}>
      <label class="muted text-ui leading-snug" for="code">Or enter the code from your email.</label>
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
        aria-invalid={codeError ? "true" : undefined}
        aria-describedby={codeError ? "code-error" : undefined}
        oninput={() => (codeError = "")}
      />
      <LiveStatus
        id="code-error"
        message={codeError}
        politeness="alert"
        visibility={codeError ? "visible" : "sr-only"}
        class={codeError ? "note note-error block" : ""}
      />
      <button class="btn mt-2 w-full" type="submit" disabled={busy !== null}>
        {busy === "code" ? "Checking…" : signup ? "Continue" : "Sign in with code"}
      </button>
    </form>
    <button type="button" class="btn btn-quiet mt-2 w-full" onclick={changeEmail} disabled={busy !== null}>Change email or send again</button>
  {/if}
    <!-- Kept while hidden, so the fields and the spam check are still there to send again. -->
    <form method="post" class="grid gap-2" onsubmit={sendLink} novalidate hidden={sent}>
      {#if signup}<input type="hidden" name="signup" value="1" />{/if}
      <label class="muted text-ui" for="email">Email</label>
      <input
        class="field px-3"
        id="email"
        bind:this={emailField}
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
      {#if signup === "invite"}
        <label class="muted mt-2 text-ui" for="invite">Invite code</label>
        <input
          class="field px-3 uppercase placeholder:normal-case"
          id="invite"
          name="invite"
          bind:value={invite}
          maxlength="40"
          autocomplete="off"
          autocapitalize="characters"
          autocorrect="off"
          spellcheck="false"
          required
          aria-invalid={inviteError ? "true" : undefined}
          aria-describedby={inviteError ? "invite-error" : undefined}
          oninput={() => (inviteError = "")}
        />
        {#if inviteError}<p class="note note-error" id="invite-error">{inviteError}</p>{/if}
      {/if}
      <div bind:this={checkSlot} class="empty:hidden"></div>
      {#if signup}
        <p class="mt-2 text-ui">By choosing Continue with email, you agree to the <a href="/terms">terms</a>. Here’s how your <a href="/privacy">data is handled</a>.</p>
      {/if}
      <button class={["btn mt-2 w-full", !signup && "btn-quiet"]} type="submit" disabled={busy !== null}>
        {busy === "email" ? "Sending…" : "Continue with email"}
      </button>
    </form>

  <LiveStatus
    message={error}
    politeness="alert"
    visibility={error ? "visible" : "sr-only"}
    class={error ? "note note-error mt-5 block" : ""}
  />

  {#if signup}
    <p class="muted mt-6 text-ui">Already have an account? <a class="touch-link" href="/login">Sign in</a>.</p>
  {:else if canSignUp}
    <p class="muted mt-6 text-ui">New here? <a class="touch-link" href="/signup">Create an account</a>.</p>
  {/if}
</div>
{/if}
