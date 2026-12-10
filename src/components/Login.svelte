<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount } from "svelte";

  let supported = $state(true);
  let busy = $state<"passkey" | "email" | "code" | null>(null);
  let error = $state("");
  let sent = $state(false);

  onMount(() => {
    supported = browserSupportsWebAuthn();
  });

  async function signInWithPasskey() {
    busy = "passkey";
    error = "";
    try {
      const options = await actions.auth.signInOptions();
      if (options.error) throw new Error(options.error.message);
      const response = await startAuthentication({ optionsJSON: options.data });
      const result = await actions.auth.signIn({ response });
      if (result.error) throw new Error(result.error.message);
      window.location.assign("/");
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      error = name === "NotAllowedError" ? "" : err instanceof Error ? err.message : "Sign-in failed.";
    } finally {
      busy = null;
    }
  }

  async function sendLink(event: SubmitEvent) {
    event.preventDefault();
    busy = "email";
    error = "";
    const result = await actions.auth.requestEmailLink(new FormData(event.currentTarget as HTMLFormElement));
    busy = null;
    if (result.error) error = result.error.message;
    else sent = true;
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

<div class="card">
  <div class="mb-5 flex items-center gap-2">
    <svg class="size-6 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <clipPath id="login-bean-l">
          <path d="M2 2 H12 C9.2 8.2 14.8 15.8 12 22 H2 Z" />
        </clipPath>
        <clipPath id="login-bean-r">
          <path d="M12 2 H22 V22 H12 C14.8 15.8 9.2 8.2 12 2 Z" />
        </clipPath>
        <mask id="login-bean-m">
          <rect width="24" height="24" fill="#ffffff" />
          <path d="M12 3.2 C9.2 8.2 14.8 15.8 12 20.8" fill="none" stroke="#000000" stroke-width="1.8" stroke-linecap="round" />
        </mask>
      </defs>
      <g transform="rotate(-22 12 12)" mask="url(#login-bean-m)">
        <ellipse cx="12" cy="12" rx="6.6" ry="8.6" fill="var(--color-ink)" clip-path="url(#login-bean-l)" />
        <ellipse cx="12" cy="12" rx="6.6" ry="8.6" fill="var(--color-accent)" clip-path="url(#login-bean-r)" />
      </g>
    </svg>
    <h1 class="m-0 text-[1.5rem] tracking-[-0.02em]">Parchment</h1>
  </div>

  {#if supported}
    <button class="btn w-full" onclick={signInWithPasskey} disabled={busy !== null}>
      {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
    </button>
    <p class="muted mt-5 mb-3 text-center text-[0.9rem]">or get a link by email</p>
  {:else}
    <p class="muted">This browser can't use passkeys, so sign in with an email link.</p>
  {/if}

  {#if sent}
    <p class="note mt-4">If that's the owner's address, a sign-in link is on its way. It works once, for 15 minutes.</p>
    <form class="mt-5 grid gap-[0.6rem]" onsubmit={useCode}>
      <label class="muted text-[0.9rem]" for="code">Opened the link in another browser? Type the code it shows.</label>
      <input
        class="field font-ui text-[1.2rem] tracking-[0.15em] uppercase"
        id="code"
        name="code"
        autocomplete="one-time-code"
        autocapitalize="characters"
        autocorrect="off"
        spellcheck="false"
        maxlength="12"
        required
      />
      <button class="btn w-full" type="submit" disabled={busy !== null}>
        {busy === "code" ? "Checking…" : "Sign in with code"}
      </button>
    </form>
  {:else}
    <form class="grid gap-[0.6rem]" onsubmit={sendLink}>
      <label class="muted text-[0.9rem]" for="email">Email</label>
      <input class="field" id="email" name="email" type="email" autocomplete="email" required />
      <button class="btn btn-quiet w-full" type="submit" disabled={busy !== null}>
        {busy === "email" ? "Sending…" : "Email me a link"}
      </button>
    </form>
  {/if}

  {#if error}
    <p class="note note-error mt-4" role="alert">{error}</p>
  {/if}
</div>
