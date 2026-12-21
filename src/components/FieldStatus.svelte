<script lang="ts">
  import Icon from "./Icon.svelte";

  let { status }: { status: "idle" | "saving" | "saved" | "error" } = $props();
</script>

<span class="sr-only" role="status">{#if status === "saving"}Saving…{:else if status === "saved"}Saved{/if}</span>
<span
  class={`pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted transition-opacity duration-150 motion-reduce:transition-none ${status === "saved" ? "opacity-100" : "opacity-0"}`}
  aria-hidden="true"
>
  <Icon name="check" />
</span>
