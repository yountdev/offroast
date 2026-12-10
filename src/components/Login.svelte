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
    <svg class="size-5 shrink-0 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6.5 3H14l5 5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4.5A1.5 1.5 0 0 1 6.5 3Z" />
      <path d="M14 3v4.2a.8.8 0 0 0 .8.8H19" />
      <circle cx="12" cy="14" r="1.75" fill="currentColor" stroke="none" />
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
