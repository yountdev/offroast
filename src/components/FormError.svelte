<script lang="ts">
  interface Props {
    id: string;
    message?: string | null;
    class?: string;
  }

  let { id, message, class: className = "" }: Props = $props();
</script>

{#if message}<p {id} class={["note note-error", className]} role="alert">{message}</p>{/if}
