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
  <h1 class="mb-5 text-[1.75rem]">Sign in</h1>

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
