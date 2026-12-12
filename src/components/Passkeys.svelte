<script lang="ts">
  import { actions } from "astro:actions";
  import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
  import { onMount } from "svelte";
  import { showToast } from "../lib/toast";

  interface Passkey {
    id: string;
    name: string;
    createdAt: string;
    lastUsedAt: string | null;
  }

  let { initial, prompt = false }: { initial: Passkey[]; prompt?: boolean } = $props();

  let passkeys = $state<Passkey[]>([...initial]);
  let supported = $state(true);
  let busyAction = $state<"add" | "remove" | null>(null);
  let error = $state("");
  let editing = $state<string | null>(null);
  let confirmRemove = $state<string | null>(null);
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
    busyAction = "add";
    error = "";
    try {
      const options = await actions.auth.registerOptions();
      if (options.error) throw new Error(options.error.message);
      const response = await startRegistration({ optionsJSON: options.data });
      const result = await actions.auth.register({ name: guessName(), response });
      if (result.error) throw new Error(result.error.message);
      passkeys = [...passkeys, result.data];
      prompt = false;
      showToast(`Added passkey "${result.data.name}".`);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "InvalidStateError") error = "This device already has a passkey here.";
      else if (name !== "NotAllowedError") error = err instanceof Error ? err.message : "Couldn't add the passkey.";
    } finally {
      busyAction = null;
    }
  }

  async function rename(id: string) {
    const name = draft.trim();
    if (!name) return;
    const result = await actions.auth.renamePasskey({ id, name });
    if (result.error) return void (error = result.error.message);
    passkeys = passkeys.map((p) => (p.id === id ? { ...p, name } : p));
    editing = null;
    showToast(`Renamed passkey to "${name}".`);
  }

  async function remove(passkey: Passkey) {
    busyAction = "remove";
    error = "";
    const result = await actions.auth.deletePasskey({ id: passkey.id });
    busyAction = null;
    if (result.error) return void (error = result.error.message);
    passkeys = passkeys.filter((p) => p.id !== passkey.id);
    confirmRemove = null;
    showToast(`Removed passkey "${passkey.name}".`);
  }

  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
</script>

{#if prompt && supported && passkeys.length === 0}
  <div class="mb-4 rounded-md bg-accent/12 px-4 py-[0.85rem] font-ui">
    <p class="m-0">You signed in with an email link. Add a passkey so next time is one tap.</p>
  </div>
{/if}

<ul class="m-0 mb-4 grid list-none gap-2 p-0">
  {#each passkeys as passkey (passkey.id)}
    <li class="flex flex-wrap items-center justify-between gap-3 border-b border-line py-[0.85rem]">
      {#if editing === passkey.id}
        <form class="flex flex-wrap gap-2" onsubmit={(e) => { e.preventDefault(); rename(passkey.id); }}>
          <input class="field flex-[1_1_10rem]" bind:value={draft} maxlength="60" aria-label="Passkey name" />
          <button class="btn" type="submit">Save</button>
          <button class="btn btn-quiet" type="button" onclick={() => (editing = null)}>Cancel</button>
        </form>
      {:else}
        <div class="grid gap-[0.15rem]">
          <strong>{passkey.name}</strong>
          <span class="muted text-[0.9rem]">
            Added {date(passkey.createdAt)}{passkey.lastUsedAt ? ` — last used ${date(passkey.lastUsedAt)}` : ""}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {#if confirmRemove === passkey.id}
            <span class="font-ui text-[0.88rem] text-muted">Remove passkey?</span>
            <button type="button" class="btn btn-small btn-danger" disabled={busyAction !== null} onclick={() => remove(passkey)}>
              {busyAction === "remove" ? "Removing…" : "Yes, remove"}
            </button>
            <button type="button" class="btn btn-small btn-quiet" disabled={busyAction !== null} onclick={() => (confirmRemove = null)}>Keep</button>
          {:else}
            <button type="button" class="btn btn-quiet" disabled={busyAction !== null} onclick={() => { editing = passkey.id; confirmRemove = null; draft = passkey.name; }}>Rename</button>
            <button type="button" class="btn btn-danger" disabled={busyAction !== null} onclick={() => (confirmRemove = passkey.id)}>Remove</button>
          {/if}
        </div>
      {/if}
    </li>
  {:else}
    <li class="muted flex flex-wrap items-center justify-between gap-3 border-b border-line py-[0.85rem] text-[0.9rem]">No passkeys yet.</li>
  {/each}
</ul>

{#if supported}
  <button type="button" class="btn" onclick={add} disabled={busyAction !== null}>{busyAction === "add" ? "Waiting for your device…" : "Add a passkey on this device"}</button>
{:else}
  <p class="muted my-4 text-[0.9rem]">This browser can't create passkeys. Use the email link to sign in here.</p>
{/if}

{#if error}
  <p class="note note-error mt-3" role="alert">{error}</p>
{/if}
