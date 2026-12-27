<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
  import { onMount, tick } from "svelte";
  import { queueToast } from "../lib/toast";

  export type EmailLinkView = "checking" | "sign-in" | "other-browser" | "expired" | "missing" | "refused";

  interface Props {
    initialView: EmailLinkView;
    initialToken?: string;
    initialSignup?: boolean;
    preview?: boolean;
  }

  let { initialView, initialToken = "", initialSignup = false, preview = false }: Props = $props();

  let view = $state<EmailLinkView>(initialView);
  let token = $state(initialToken);
  let signup = $state(initialSignup);
  let busy = $state(false);
  let error = $state("");
  let heading = $state<HTMLHeadingElement>();

  function readHashToken(): string {
    const hash = window.location.hash.replace(/^#/, "");
    return new URLSearchParams(hash).get("t")?.trim() ?? "";
  }

  async function focusHeading() {
    await tick();
    heading?.focus();
  }

  async function checkHashToken() {
    const next = readHashToken();
    if (!next) return false;
    history.replaceState(null, "", window.location.pathname);
    token = next;
    view = "checking";
    error = "";
    try {
      const result = await actions.auth.checkEmailLink({ token: next });
      if (token !== next) return true;
      if (result.error) {
        view = "expired";
      } else {
        signup = result.data.signup;
        view = result.data.status === "same-browser" ? "sign-in" : result.data.status === "other-browser" ? "other-browser" : "expired";
      }
    } catch {
      if (token !== next) return true;
      view = "missing";
      error = "The connection dropped. Open the link from your email again, or type the code where you asked.";
    }
    await focusHeading();
    return true;
  }

  onMount(() => {
    if (preview) return;
    const hadHash = readHashToken() !== "";
    if (hadHash) {
      void checkHashToken();
    } else if (window.location.search.includes("t=")) {
      history.replaceState(null, "", window.location.pathname);
    }
    const onHash = () => void checkHashToken();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  });

  function notifyTabs() {
    try {
      const channel = new BroadcastChannel("offroast-auth");
      channel.postMessage(null);
      channel.close();
    } catch {
      // BroadcastChannel may be unavailable in restricted contexts.
    }
  }

  async function confirmSignIn(event: SubmitEvent) {
    if (!token) return;
    event.preventDefault();
    busy = true;
    error = "";
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const result = await actions.auth.consumeEmailLink({ token, timeZone });
      if (result.error) {
        error = result.error.message;
        return;
      }
      if (!result.data.ok) {
        signup = result.data.signup;
        view = result.data.reason;
        await focusHeading();
        return;
      }
      notifyTabs();
      if (result.data.suggestPasskey && browserSupportsWebAuthn()) {
        queueToast({
          id: "suggest-passkey",
          message: "Signed in",
          description: "Skip the email next time.",
          tone: "default",
          link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
        });
      }
      window.location.assign(result.data.redirect);
    } catch {
      error = "The connection dropped. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="card" aria-live="polite" aria-busy={view === "checking"}>
  {#if view === "checking"}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>Checking your link…</h1>
    <p class="muted">One moment.</p>
  {:else if view === "sign-in"}
    <form method="post" onsubmit={confirmSignIn}>
      <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>{signup ? "Finish creating your account" : "Confirm sign-in"}</h1>
      <input type="hidden" name="t" value={token} />
      <button class="btn" type="submit" disabled={busy}>
        {busy ? (signup ? "Creating account…" : "Signing in…") : signup ? "Create account" : "Sign in"}
      </button>
    </form>
  {:else if view === "other-browser"}
    <h1 class="page-title mb-3 focus:outline-none" tabindex="-1" bind:this={heading}>Go back to where you asked</h1>
    <p class="muted mb-4">Type the code from your email in the browser where you asked for it.</p>
    <p class="muted text-ui">Only type it at offroast.app, in the browser where you asked. We’ll never ask you for it.</p>
  {:else if view === "missing"}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>Open the link or use the code</h1>
    <p class="muted mb-5">Go back to where you asked and type the code from your email, or open the link from your email again.</p>
    <a class="btn btn-quiet" href="/login">Get a sign-in link</a>
  {:else if view === "refused"}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>We couldn’t create your account</h1>
    <p class="muted mb-5">Your invite may have expired or been used up, or sign-ups may have closed.</p>
    <a class="btn btn-quiet" href="/signup">Back to sign-up</a>
  {:else}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>Link expired</h1>
    <p class="muted mb-5">This link has expired or was already used.</p>
    <a class="btn btn-quiet" href={signup ? "/signup" : "/login"}>Get a new link</a>
  {/if}
  {#if error}
    <p class="note note-error mt-4" role="alert">{error}</p>
  {/if}
</div>
