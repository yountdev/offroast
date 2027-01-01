<script lang="ts">
  import { untrack } from "svelte";
  import { actions } from "../../lib/client";
  import { restoreFocus } from "../../lib/focus";
  import { showToast } from "../../lib/toast";

  interface Device {
    id: string;
    label: string | null;
    current: boolean;
    active: string;
  }

  let { initial }: { initial: Device[] } = $props();
  let devices = $state(untrack(() => [...initial]));
  let busy = $state<string | null>(null);
  let error = $state("");
  let listEl = $state<HTMLUListElement>();

  const findSignOutButton = (id: string) =>
    Array.from(listEl?.querySelectorAll<HTMLElement>("[data-device-signout]") ?? []).find(
      (el) => el.getAttribute("data-device-signout") === id,
    ) ?? null;

  async function signOut(device: Device) {
    busy = device.id;
    error = "";
    let result: Awaited<ReturnType<typeof actions.account.endSession>>;
    let shouldFocus = false;
    try {
      result = await actions.account.endSession({ id: device.id });
      shouldFocus = document.activeElement === document.body || document.activeElement === findSignOutButton(device.id);
    } finally {
      busy = null;
    }
    if (result.error && result.error.code !== "NOT_FOUND") {
      error = result.error.message;
      if (shouldFocus) void restoreFocus(() => findSignOutButton(device.id), () => listEl);
      return;
    }
    const alreadySignedOut = result.error?.code === "NOT_FOUND";
    const removable = devices.filter((d) => !d.current);
    const idx = removable.findIndex((d) => d.id === device.id);
    const remainingRemovable = removable.filter((d) => d.id !== device.id);
    const nextDevice = remainingRemovable[idx] ?? remainingRemovable[idx - 1] ?? null;
    devices = devices.filter((d) => d.id !== device.id);
    showToast(alreadySignedOut ? "Already signed out" : "Signed out", { description: device.label ?? "Unknown device" });
    if (!shouldFocus) return;
    void restoreFocus(
      () => (nextDevice ? findSignOutButton(nextDevice.id) : null),
      () => listEl,
    );
  }
</script>

<ul bind:this={listEl} tabindex="-1" class="settings-panel">
  {#each devices as device (device.id)}
    <li class="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-title">{device.label ?? "Unknown device"}</span>
        <span class="settings-row-hint">{device.current ? "This device" : `Last used ${device.active}`}</span>
      </div>
      {#if !device.current}
        <div class="settings-row-control">
          <button
            type="button"
            class="row-action"
            data-device-signout={device.id}
            disabled={busy !== null}
            onclick={() => signOut(device)}
            aria-label={`Sign out ${device.label ?? "unknown device"}`}
          >
            {busy === device.id ? "Signing out…" : "Sign out"}
          </button>
        </div>
      {/if}
    </li>
  {/each}
</ul>
{#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
