<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
  import { onMount } from "svelte";

  interface Passkey {
    id: string;
    name: string;
    createdAt: string;
    lastUsedAt: string | null;
  }

  let { initial, prompt = false }: { initial: Passkey[]; prompt?: boolean } = $props();

  let passkeys = $state<Passkey[]>([...initial]);
  let supported = $state(true);
  let busy = $state(false);
  let error = $state("");
  let editing = $state<string | null>(null);
  let draft = $state("");

  onMount(() => {
    supported = browserSupportsWebAuthn();
  });

  function guessName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return "iPhone";
    if (/iPad/.test(ua)) return "iPad";
    if (/Android/.test(ua)) return "Android";
    if (/Mac OS X/.test(ua)) return "Mac";
    if (/Windows/.test(ua)) return "Windows";
    return "Passkey";
  }

  async function add() {
    busy = true;
    error = "";
    try {
      const options = await actions.auth.registerOptions();
      if (options.error) throw new Error(options.error.message);
      const response = await startRegistration({ optionsJSON: options.data });
      const result = await actions.auth.register({ name: guessName(), response });
      if (result.error) throw new Error(result.error.message);
      passkeys = [...passkeys, result.data];
      prompt = false;
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "InvalidStateError") error = "This device already has a passkey here.";
      else if (name !== "NotAllowedError") error = err instanceof Error ? err.message : "Couldn't add the passkey.";
    } finally {
      busy = false;
    }
  }

  async function rename(id: string) {
    const name = draft.trim();
    if (!name) return;
    const result = await actions.auth.renamePasskey({ id, name });
    if (result.error) return void (error = result.error.message);
    passkeys = passkeys.map((p) => (p.id === id ? { ...p, name } : p));
    editing = null;
  }

  async function remove(passkey: Passkey) {
    if (!confirm(`Remove "${passkey.name}"? You won't be able to sign in with it anymore.`)) return;
    const result = await actions.auth.deletePasskey({ id: passkey.id });
    if (result.error) return void (error = result.error.message);
    passkeys = passkeys.filter((p) => p.id !== passkey.id);
  }

  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
</script>

{#if prompt && supported && passkeys.length === 0}
  <div class="callout">
    <p>You signed in with an email link. Add a passkey so next time is one tap.</p>
  </div>
{/if}

<ul>
  {#each passkeys as passkey (passkey.id)}
    <li>
      {#if editing === passkey.id}
        <form onsubmit={(e) => { e.preventDefault(); rename(passkey.id); }}>
          <input class="field" bind:value={draft} maxlength="60" aria-label="Passkey name" />
          <button class="btn" type="submit">Save</button>
          <button class="btn quiet" type="button" onclick={() => (editing = null)}>Cancel</button>
        </form>
      {:else}
        <div>
          <strong>{passkey.name}</strong>
          <span class="muted">
            Added {date(passkey.createdAt)}{passkey.lastUsedAt ? ` · last used ${date(passkey.lastUsedAt)}` : ""}
          </span>
        </div>
        <div class="row">
          <button class="btn quiet" onclick={() => { editing = passkey.id; draft = passkey.name; }}>Rename</button>
          <button class="btn danger" onclick={() => remove(passkey)}>Remove</button>
        </div>
      {/if}
    </li>
  {:else}
    <li class="muted">No passkeys yet.</li>
  {/each}
</ul>

{#if supported}
  <button class="btn" onclick={add} disabled={busy}>{busy ? "Waiting for your device…" : "Add a passkey on this device"}</button>
{:else}
  <p class="muted">This browser can't create passkeys. Use the email link to sign in here.</p>
{/if}

{#if error}
  <p class="note error" role="alert">{error}</p>
{/if}

<style>
  ul {
    list-style: none;
    margin: 0 0 1rem;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.85rem 0;
    border-bottom: 1px solid var(--line);
  }
  li div:first-child {
    display: grid;
    gap: 0.15rem;
  }
  .muted {
    font-size: 0.9rem;
  }
  .row,
  form {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  form .field {
    flex: 1 1 10rem;
  }
  .callout {
    margin-bottom: 1rem;
    padding: 0.85rem 1rem;
    border-radius: 0.75rem;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    font-family: var(--font-ui);
  }
  .callout p {
    margin: 0;
  }
  .note {
    margin-top: 0.75rem;
  }
</style>
