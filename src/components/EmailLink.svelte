<script lang="ts">
  import { actions } from "astro:actions";
  import { onMount } from "svelte";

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

  function readHashToken(): string {
    const hash = window.location.hash.replace(/^#/, "");
    return new URLSearchParams(hash).get("t")?.trim() ?? "";
  }

  async function checkHashToken() {
    const next = readHashToken();
    if (!next) return false;
    history.replaceState(null, "", window.location.pathname);
    token = next;
    view = "checking";
    error = "";
    const result = await actions.auth.checkEmailLink({ token: next });
    if (result.error) {
      view = "expired";
      return true;
    }
    signup = result.data.signup;
    view = result.data.status === "same-browser" ? "sign-in" : result.data.status === "other-browser" ? "other-browser" : "expired";
    return true;
  }

  onMount(() => {
    if (preview) return;
    if (window.location.search.includes("t=")) {
      history.replaceState(null, "", window.location.pathname);
    }
    void checkHashToken();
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
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const result = await actions.auth.consumeEmailLink({ token, timeZone });
    busy = false;
    if (result.error) {
      error = result.error.message;
      return;
    }
    if (!result.data.ok) {
      signup = result.data.signup;
      view = result.data.reason;
      return;
    }
    notifyTabs();
    window.location.assign(result.data.redirect);
  }
</script>

<div class="card">
  {#if view === "checking"}
    <h1 class="page-title mb-4">Checking your link…</h1>
    <p class="muted">One moment.</p>
  {:else if view === "sign-in"}
    <form method="post" onsubmit={confirmSignIn}>
      <h1 class="page-title mb-4">{signup ? "Finish creating your account" : "Confirm sign-in"}</h1>
      <input type="hidden" name="t" value={token} />
      <button class="btn" type="submit" disabled={busy}>
        {busy ? (signup ? "Creating account…" : "Signing in…") : signup ? "Create account" : "Sign in"}
      </button>
    </form>
    {#if error}
      <p class="note note-error mt-4" role="alert">{error}</p>
    {/if}
  {:else if view === "other-browser"}
    <h1 class="page-title mb-3">Go back to where you asked</h1>
    <p class="muted mb-4">Type the code from your email in the browser where you asked for it.</p>
    <p class="muted text-ui">Only type it at offroast.app, in the browser where you asked. We’ll never ask you for it.</p>
  {:else if view === "missing"}
    <h1 class="page-title mb-4">Open the link or use the code</h1>
    <p class="muted mb-5">Go back to where you asked and type the code from your email, or open the link from your email again.</p>
    <a class="btn btn-quiet" href="/login">Get a sign-in link</a>
  {:else if view === "refused"}
    <h1 class="page-title mb-4">We couldn’t create your account</h1>
    <p class="muted mb-5">Your invite may have expired or been used up, or sign-ups may have closed.</p>
    <a class="btn btn-quiet" href="/signup">Back to sign-up</a>
  {:else}
    <h1 class="page-title mb-4">Link expired</h1>
    <p class="muted mb-5">This link has expired, was already used or had too many incorrect code attempts.</p>
    <a class="btn btn-quiet" href={signup ? "/signup" : "/login"}>Get a new link</a>
  {/if}
</div>
