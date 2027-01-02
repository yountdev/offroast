<script lang="ts">
  import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
  import { onMount, untrack } from "svelte";
  import { actions } from "../lib/client";
  import { setHasPasskey, withRecentSignIn } from "../lib/confirm-identity.svelte";
  import { focusAfterTick, restoreFocus } from "../lib/focus";
  import { reloadWithToast, showToast } from "../lib/toast";
  import { guardUnsavedChanges } from "../lib/unsaved";
  import DiscardConfirm from "./DiscardConfirm.svelte";
  import LiveStatus from "./LiveStatus.svelte";
  import RowActionButton from "./RowActionButton.svelte";

  interface Passkey {
    id: string;
    name: string;
    createdAt: string;
    lastUsedAt: string | null;
  }

  interface Props {
    initial: Passkey[];
    /** What password managers call this account's passkeys. */
    accountName: string;
    prompt?: boolean;
    /** Whether the account has no bags yet, so the confirmation toast links to `/add`. */
    isNew?: boolean;
  }
  let { initial, accountName, prompt = false, isNew = false }: Props = $props();

  type PendingDiscard = { kind: "cancel"; id: string } | { kind: "rename"; passkey: Passkey } | { kind: "remove"; id: string };

  let passkeys = $state<Passkey[]>(untrack(() => [...initial]));
  let supported = $state(true);
  let busyAction = $state<"add" | "rename" | "remove" | null>(null);
  let error = $state("");
  let renameError = $state("");
  let editing = $state<string | null>(null);
  let confirmRemove = $state<string | null>(null);
  let pendingDiscard = $state<PendingDiscard | null>(null);
  let draft = $state("");
  let listEl = $state<HTMLUListElement>();
  let renameInput = $state<HTMLInputElement>();
  let cancelRenameBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let keepRemoveBtn = $state<HTMLButtonElement>();
  let addBtn = $state<HTMLButtonElement>();

  const activePasskey = $derived(editing === null ? undefined : passkeys.find((p) => p.id === editing));
  const dirty = $derived(Boolean(activePasskey && draft !== activePasskey.name));

  $effect(() => {
    if (!dirty) pendingDiscard = null;
  });

  $effect(() => guardUnsavedChanges(() => dirty));

  const findRowControl = (attr: string, id: string) =>
    Array.from(listEl?.querySelectorAll<HTMLElement>(`[${attr}]`) ?? []).find((el) => el.getAttribute(attr) === id) ?? null;

  function applyStartRename(passkey: Passkey) {
    pendingDiscard = null;
    editing = passkey.id;
    confirmRemove = null;
    renameError = "";
    draft = passkey.name;
    void focusAfterTick(() => renameInput);
  }

  function startRename(passkey: Passkey) {
    if (dirty && editing !== passkey.id) {
      confirmRemove = null;
      pendingDiscard = { kind: "rename", passkey };
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    applyStartRename(passkey);
  }

  function applyCancelRename(id: string) {
    pendingDiscard = null;
    editing = null;
    renameError = "";
    void restoreFocus(() => findRowControl("data-passkey-rename", id), () => addBtn ?? listEl);
  }

  function cancelRename(id: string) {
    if (busyAction !== null) return;
    if (dirty && editing === id) {
      pendingDiscard = { kind: "cancel", id };
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    applyCancelRename(id);
  }

  function confirmDiscard() {
    const action = pendingDiscard;
    if (!action) return;
    pendingDiscard = null;
    if (action.kind === "cancel") applyCancelRename(action.id);
    else if (action.kind === "rename") applyStartRename(action.passkey);
    else applyStartRemove(action.id);
  }

  function dismissDiscard() {
    const action = pendingDiscard;
    pendingDiscard = null;
    if (!action) return;
    if (action.kind === "cancel") {
      void restoreFocus(() => cancelRenameBtn, () => renameInput);
    } else if (action.kind === "rename") {
      void restoreFocus(() => findRowControl("data-passkey-rename", action.passkey.id), () => renameInput);
    } else {
      void restoreFocus(() => findRowControl("data-passkey-remove", action.id), () => renameInput);
    }
  }

  function applyStartRemove(id: string) {
    pendingDiscard = null;
    editing = null;
    renameError = "";
    confirmRemove = id;
    void focusAfterTick(() => keepRemoveBtn);
  }

  // Removing reloads the page, so an unsaved rename of another passkey is settled first.
  function startRemove(id: string) {
    if (dirty) {
      confirmRemove = null;
      pendingDiscard = { kind: "remove", id };
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    applyStartRemove(id);
  }

  function cancelRemove(id: string) {
    if (busyAction !== null) return;
    confirmRemove = null;
    void restoreFocus(() => findRowControl("data-passkey-remove", id), () => addBtn ?? listEl);
  }

  function onConfirmKeydown(event: KeyboardEvent, id: string) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cancelRemove(id);
  }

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
    let confirmed = false;
    try {
      let tries = 0;
      const options = await withRecentSignIn(
        () => (tries++, actions.auth.registerOptions()),
        () => addBtn ?? listEl,
      );
      if (!options) return;
      confirmed = tries > 1;
      if (options.error) throw new Error(options.error.message);
      const response = await startRegistration({ optionsJSON: options.data });
      const result = await actions.auth.register({ name: guessName(), response });
      if (result.error) throw new Error(result.error.message);
      passkeys = [...passkeys, result.data];
      setHasPasskey(passkeys.length > 0);
      prompt = false;
      if (isNew) {
        showToast(`Added passkey "${result.data.name}".`, { link: { label: "Add a bag", href: "/add" } });
      } else {
        showToast(`Added passkey "${result.data.name}".`);
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "InvalidStateError") error = "This device already has a passkey here.";
      // Safari can refuse a second prompt from the same click.
      else if (name === "NotAllowedError" && confirmed) error = "You’re confirmed. Choose Add a passkey again to finish.";
      else if (name !== "NotAllowedError") error = err instanceof Error ? err.message : "Couldn't add the passkey.";
    } finally {
      busyAction = null;
    }
  }

  async function rename(id: string) {
    if (busyAction !== null) return;
    const name = draft.trim();
    if (!name) {
      renameError = "Enter a passkey name.";
      void focusAfterTick(() => renameInput);
      return;
    }
    busyAction = "rename";
    renameError = "";
    let result: Awaited<ReturnType<typeof actions.auth.renamePasskey>>;
    try {
      result = await actions.auth.renamePasskey({ id, name });
    } finally {
      busyAction = null;
    }
    if (result.error) {
      if (editing === id && draft.trim() === name) renameError = result.error.message;
      return;
    }
    passkeys = passkeys.map((p) => (p.id === id ? { ...p, name } : p));
    pendingDiscard = null;
    editing = null;
    showToast(`Renamed passkey to "${name}".`);
    void restoreFocus(() => findRowControl("data-passkey-rename", id), () => addBtn ?? listEl);
  }

  async function remove(passkey: Passkey) {
    busyAction = "remove";
    error = "";
    let result: Awaited<ReturnType<typeof actions.auth.deletePasskey>> | null = null;
    try {
      result = await withRecentSignIn(
        () => actions.auth.deletePasskey({ id: passkey.id }),
        () => addBtn ?? listEl,
      );
    } finally {
      busyAction = null;
    }
    if (!result) return;
    if (result.error) return void (error = result.error.message);
    const idx = passkeys.findIndex((p) => p.id === passkey.id);
    const remaining = passkeys.filter((p) => p.id !== passkey.id);
    const nextPasskey = remaining[idx] ?? remaining[idx - 1] ?? null;
    passkeys = remaining;
    setHasPasskey(remaining.length > 0);
    // Lets the password manager drop it too, where the browser supports that.
    try {
      const pkc = window.PublicKeyCredential as unknown as
        | { signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void> }
        | undefined;
      void Promise.resolve(pkc?.signalUnknownCredential?.({ rpId: location.hostname, credentialId: passkey.id })).catch(
        () => {},
      );
    } catch {
      // Ignore unsupported or synchronous errors from signalUnknownCredential.
    }
    confirmRemove = null;
    reloadWithToast({
      message: `Removed passkey "${passkey.name}"`,
      description: "Your other devices were signed out.",
    });
    void restoreFocus(
      () => (nextPasskey ? findRowControl("data-passkey-rename", nextPasskey.id) : null),
      () => addBtn ?? listEl,
    );
  }

  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
</script>

<p class="settings-intro">
  If you lose your passkeys, you can sign in with a link sent to your email.
  {#if passkeys.length > 0}In your password manager, look for <strong class="font-semibold whitespace-nowrap text-ink">{accountName}</strong>. An older passkey may still show a different name.{/if}
</p>

{#if prompt && supported && passkeys.length === 0}
  <div class="mb-4 rounded-md bg-accent/12 px-4 py-[0.85rem] font-ui">
    <p class="m-0">You signed in with an email link. Add a passkey so next time is one tap.</p>
  </div>
{/if}

<ul bind:this={listEl} tabindex="-1" class="settings-panel outline-none">
  {#each passkeys as passkey (passkey.id)}
    <li class="settings-row settings-row-wrap">
      {#if editing === passkey.id}
        <form class="flex w-full flex-wrap items-center gap-2" onsubmit={(e) => { e.preventDefault(); rename(passkey.id); }}>
          <input
            bind:this={renameInput}
            class="field flex-[1_1_12rem]"
            bind:value={draft}
            maxlength="60"
            aria-label="Passkey name"
            aria-invalid={renameError ? "true" : undefined}
            aria-describedby={renameError ? "rename-error" : undefined}
            oninput={() => {
              renameError = "";
            }}
          />
          {#if pendingDiscard}
            <DiscardConfirm
              as="span"
              labelId="passkey-discard-label"
              onDiscard={confirmDiscard}
              onKeepEditing={dismissDiscard}
              bind:keepEditingBtn
            />
          {:else}
            <button class="btn" type="submit" disabled={busyAction !== null}>
              {busyAction === "rename" ? "Saving…" : "Save"}
            </button>
            <button bind:this={cancelRenameBtn} class="btn btn-quiet" type="button" disabled={busyAction !== null} onclick={() => cancelRename(passkey.id)}>Cancel</button>
          {/if}
        </form>
      {:else}
        <div class="settings-row-text">
          <span class="settings-row-title">{passkey.name}</span>
          <span class="settings-row-hint">
            Added {date(passkey.createdAt)}{passkey.lastUsedAt ? `, last used ${date(passkey.lastUsedAt)}` : ""}
          </span>
        </div>
        <div
          class={[
            "settings-row-control flex-wrap justify-end",
            confirmRemove === passkey.id && "max-sm:w-full max-sm:flex-col max-sm:items-stretch",
          ]}
          role={confirmRemove === passkey.id ? "group" : undefined}
          aria-labelledby={confirmRemove === passkey.id ? "passkey-remove-confirm" : undefined}
        >
          {#if confirmRemove === passkey.id}
            <span id="passkey-remove-confirm" class="text-ui text-muted">Remove this passkey? This signs out your other devices.</span>
            <span class="flex flex-nowrap items-center gap-2">
              <button type="button" class="btn btn-small btn-danger max-sm:flex-1" disabled={busyAction !== null} onclick={() => remove(passkey)} onkeydown={(e) => onConfirmKeydown(e, passkey.id)}>
                {busyAction === "remove" ? "Removing…" : "Yes, remove"}
              </button>
              <button bind:this={keepRemoveBtn} type="button" class="btn btn-small btn-quiet max-sm:flex-1" disabled={busyAction !== null} onclick={() => cancelRemove(passkey.id)} onkeydown={(e) => onConfirmKeydown(e, passkey.id)}>Keep</button>
            </span>
          {:else}
            <RowActionButton label="Rename" context={passkey.name} data-passkey-rename={passkey.id} disabled={busyAction !== null} onclick={() => startRename(passkey)} />
            <RowActionButton label="Remove" context={passkey.name} class="row-action row-action-danger" data-passkey-remove={passkey.id} disabled={busyAction !== null} onclick={() => startRemove(passkey.id)} />
          {/if}
        </div>
      {/if}
    </li>
  {:else}
    <li class="settings-row text-ui text-muted">No passkeys yet.</li>
  {/each}
  <li class="settings-row settings-row-wrap">
    {#if supported}
      <div class="settings-row-text">
        <span class="settings-row-title">This device</span>
        <span class="settings-row-hint">Sign in here without waiting for an email link.</span>
      </div>
      <div class="settings-row-control">
        <button bind:this={addBtn} type="button" class="btn btn-quiet" onclick={add} disabled={busyAction !== null}>
          {busyAction === "add" ? "Waiting for your device…" : "Add a passkey"}
        </button>
      </div>
    {:else}
      <p class="m-0 text-ui text-muted">This browser can't create passkeys. Use the email link to sign in here.</p>
    {/if}
  </li>
</ul>

<LiveStatus
  id="rename-error"
  message={renameError}
  politeness="alert"
  visibility={renameError ? "visible" : "sr-only"}
  class={renameError ? "block note note-error mt-3" : ""}
/>
<LiveStatus
  id="passkeys-error"
  message={error}
  politeness="alert"
  visibility={error ? "visible" : "sr-only"}
  class={error ? "block note note-error mt-3" : ""}
/>
