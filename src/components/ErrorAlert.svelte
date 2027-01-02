<script lang="ts">
  import LiveStatus from "./LiveStatus.svelte";

  interface Props {
    message?: string;
    id?: string;
    class?: string;
    /**
     * With no message, keeps the empty alert in the accessibility tree for screen readers only, without the
     * note's classes. Otherwise it keeps them and is hidden while empty.
     */
    srOnlyWhenEmpty?: boolean;
  }

  let { message = "", id, class: className = "", srOnlyWhenEmpty = false }: Props = $props();

  const shown = $derived(!srOnlyWhenEmpty || Boolean(message));
</script>

<LiveStatus
  {id}
  {message}
  politeness="alert"
  visibility={shown ? "visible" : "sr-only"}
  class={shown ? `note note-error block ${srOnlyWhenEmpty ? "" : "empty:hidden"} ${className}` : ""}
/>
