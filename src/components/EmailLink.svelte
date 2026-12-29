<script lang="ts">
  import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
  import { onMount, tick, untrack } from "svelte";
  import type { EmailLinkView } from "../lib/auth/email-link-page";
  import { actions } from "../lib/client";
  import { queueToast } from "../lib/toast";
  import LiveStatus from "./LiveStatus.svelte";

  interface Props {
    initialView: EmailLinkView;
    initialToken?: string;
    initialSignup?: boolean;
    preview?: boolean;
  }

  let { initialView, initialToken = "", initialSignup = false, preview = false }: Props = $props();

  let view = $state<EmailLinkView>(untrack(() => initialView));
  let token = $state(untrack(() => initialToken));
  let signup = $state(untrack(() => initialSignup));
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

  function scrubUrl() {
    if (window.location.hash || window.location.search.includes("t=")) {
      history.replaceState(null, "", window.location.pathname);
    }
  }

  async function verifyToken(next: string) {
    if (!next) return false;
    token = next;
    view = "checking";
    error = "";
    try {
      const result = await actions.auth.checkEmailLink({ token: next });
      if (token !== next) return true;
      if (result.error?.code === "BAD_REQUEST") {
        scrubUrl();
        view = "expired";
      } else if (result.error) {
        view = "error";
      } else {
        scrubUrl();
        signup = result.data.signup;
        view = result.data.status === "same-browser" ? "sign-in" : result.data.status === "other-browser" ? "other-browser" : "expired";
      }
    } catch {
      if (token !== next) return true;
      view = "error";
    }
    await focusHeading();
    return true;
  }

  async function checkHashToken() {
    const next = readHashToken();
    if (!next) return false;
    return verifyToken(next);
  }

  function retryCheck() {
    if (preview) return;
    const next = token || readHashToken();
    if (next) void verifyToken(next);
    else view = "missing";
  }

  onMount(() => {
    if (preview) return;
    const hadHash = readHashToken() !== "";
    if (hadHash) {
      void checkHashToken();
    } else if (window.location.search.includes("t=")) {
      history.replaceState(null, "", window.location.pathname);
    } else if (view === "checking") {
      view = "missing";
    }
    const onHash = () => {
      const next = readHashToken();
      if (!next) return;
      if (next !== token) void verifyToken(next);
      else if (view !== "checking" && view !== "error") scrubUrl();
    };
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

<div class={["card", view === "checking" && "noscript:hidden"]}>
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
    <a class="btn btn-quiet" href={signup ? "/signup" : "/login"}>{signup ? "Back to sign-up" : "Get a sign-in link"}</a>
  {:else if view === "error"}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>We couldn’t check your link</h1>
    <p class="muted mb-5">The connection dropped before we could verify your link. Try again, or type the code from your email in the browser where you asked.</p>
    <div class="flex flex-wrap gap-2">
      <button class="btn" type="button" onclick={retryCheck}>Try again</button>
      <a class="btn btn-quiet" href={signup ? "/signup" : "/login"}>{signup ? "Back to sign-up" : "Back to sign-in"}</a>
    </div>
  {:else if view === "refused"}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>We couldn’t create your account</h1>
    <p class="muted mb-5">Your invite may have expired or been used up, or sign-ups may have closed.</p>
    <a class="btn btn-quiet" href="/signup">Back to sign-up</a>
  {:else}
    <h1 class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>Link expired</h1>
    <p class="muted mb-5">This link has expired or was already used.</p>
    <a class="btn btn-quiet" href={signup ? "/signup" : "/login"}>Get a new link</a>
  {/if}
  <LiveStatus message={view === "checking" ? "Checking your link…" : ""} politeness="status" />
  <LiveStatus
    message={error}
    politeness="alert"
    visibility={error ? "visible" : "sr-only"}
    class={error ? "note note-error mt-4 block" : ""}
  />
</div>
