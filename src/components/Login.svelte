<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
  import { onMount } from "svelte";

  let supported = $state(true);
  let busy = $state<"passkey" | "email" | null>(null);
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
</script>

<div class="card">
  <h1>Sign in</h1>

  {#if supported}
    <button class="btn wide" onclick={signInWithPasskey} disabled={busy !== null}>
      {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
    </button>
    <p class="divider muted">or get a link by email</p>
  {:else}
    <p class="muted">This browser can't use passkeys, so sign in with an email link.</p>
  {/if}

  {#if sent}
    <p class="note">If that's the owner's address, a sign-in link is on its way. It works once, for 15 minutes.</p>
  {:else}
    <form onsubmit={sendLink}>
      <label class="muted" for="email">Email</label>
      <input class="field" id="email" name="email" type="email" autocomplete="email" required />
      <button class="btn quiet wide" type="submit" disabled={busy !== null}>
        {busy === "email" ? "Sending…" : "Email me a link"}
      </button>
    </form>
  {/if}

  {#if error}
    <p class="note error" role="alert">{error}</p>
  {/if}
</div>

<style>
  h1 {
    margin: 0 0 1.25rem;
    font-size: 1.75rem;
  }
  .wide {
    width: 100%;
  }
  .divider {
    margin: 1.25rem 0 0.75rem;
    text-align: center;
    font-size: 0.9rem;
  }
  form {
    display: grid;
    gap: 0.6rem;
  }
  label {
    font-size: 0.9rem;
  }
  .note {
    margin-top: 1rem;
  }
</style>
