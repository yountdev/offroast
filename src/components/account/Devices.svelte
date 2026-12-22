<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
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

  async function signOut(device: Device) {
    busy = device.id;
    error = "";
    const result = await actions.account.endSession({ id: device.id });
    busy = null;
    if (result.error && result.error.code !== "NOT_FOUND") return void (error = result.error.message);
    devices = devices.filter((d) => d.id !== device.id);
    showToast("Signed out", { description: device.label ?? "Unknown device" });
  }
</script>

<ul class="settings-panel">
  {#each devices as device (device.id)}
    <li class="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-title">{device.label ?? "Unknown device"}</span>
        <span class="settings-row-hint">{device.current ? "This device" : `Last used ${device.active}`}</span>
      </div>
      {#if !device.current}
        <div class="settings-row-control">
          <button type="button" class="row-action" disabled={busy !== null} onclick={() => signOut(device)} aria-label={`Sign out ${device.label ?? "unknown device"}`}>
            {busy === device.id ? "Signing out…" : "Sign out"}
          </button>
        </div>
      {/if}
    </li>
  {/each}
</ul>
{#if error}<p class="note note-error mt-3" role="alert">{error}</p>{/if}
