<script lang="ts">
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";
  import { flushQueuedToast, restoreScroll } from "../lib/toast";

  onMount(() => {
    restoreScroll();
    flushQueuedToast();
  });
</script>

<Toaster
  expand
  visibleToasts={4}
  theme="system"
  position="bottom-right"
  duration={4500}
  gap={8}
  closeButton
  offset={{ bottom: "1.25rem", right: "1.25rem" }}
  mobileOffset={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom))", left: "1rem", right: "1rem" }}
  toastOptions={{
    classes: {
      toast: "parchment-toast",
      title: "parchment-toast-title",
      description: "parchment-toast-description",
      actionButton: "parchment-toast-action",
      cancelButton: "parchment-toast-cancel",
      closeButton: "parchment-toast-close",
      error: "parchment-toast-error",
    },
  }}
  errorIcon={null}
>
  {#snippet closeIcon()}
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  {/snippet}
</Toaster>
