<script lang="ts">
  import Icon from "./Icon.svelte";

  let {
    status,
    inline = false,
    class: className = "",
  }: { status: "idle" | "saving" | "saved" | "error"; inline?: boolean; class?: string } = $props();
</script>

<span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{#if status === "saving"}Saving…{:else if status === "saved"}Saved{/if}</span>
<span
  class={`${inline ? "inline-flex" : "pointer-events-none absolute inset-y-0 left-3 flex"} items-center text-muted transition-opacity duration-150 motion-reduce:transition-none ${status === "saved" ? "opacity-100" : "opacity-0"} ${className}`.trim()}
  aria-hidden="true"
>
  <Icon name="check" />
</span>
