<script lang="ts">
  import Icon from "./Icon.svelte";
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";
  import { flushQueuedToast, notifyIfUpdated, restoreScroll } from "../lib/toast";

  onMount(() => {
    restoreScroll();
    flushQueuedToast();
    let idle: number | undefined;
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(() => (cancel = notifyIfUpdated()));
      else cancel = notifyIfUpdated();
    }, 3000);
    // Sonner pauses its timers on hover only. Keyboard focus inside a toast should pause them too.
    const toaster = (node: EventTarget | null) =>
      node instanceof Element ? node.closest("[data-sonner-toaster]") : null;
    const onFocusIn = (event: FocusEvent) => {
      const list = toaster(event.target);
      if (list && toaster(event.relatedTarget) !== list) {
        list.dispatchEvent(new MouseEvent("mouseenter", { clientX: -1, clientY: -1 }));
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      const list = toaster(event.target);
      if (list && toaster(event.relatedTarget) !== list && !list.matches(":hover")) {
        list.dispatchEvent(new MouseEvent("mouseleave", { clientX: -10, clientY: -10 }));
      }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      cancel?.();
    };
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
  onmouseleave={(event) => {
    const list = event.currentTarget;
    queueMicrotask(() => {
      if (list.isConnected && list.contains(document.activeElement)) {
        list.dispatchEvent(new MouseEvent("mouseenter", { clientX: -1, clientY: -1 }));
      }
    });
  }}
  toastOptions={{
    classes: {
      toast: "offroast-toast",
      title: "offroast-toast-title",
      description: "offroast-toast-description",
      actionButton: "offroast-toast-action",
      cancelButton: "offroast-toast-cancel",
      closeButton: "offroast-toast-close",
      error: "offroast-toast-error",
    },
  }}
  errorIcon={null}
>
  {#snippet closeIcon()}
    <Icon name="x" size={14} />
  {/snippet}
</Toaster>
