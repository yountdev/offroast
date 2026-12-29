<script lang="ts">
  interface Props {
    labelId: string;
    message?: string;
    disabled?: boolean;
    as?: "div" | "span";
    class?: string;
    keepEditingBtn?: HTMLButtonElement;
    onDiscard: () => void;
    onKeepEditing: () => void;
  }

  let {
    labelId,
    message = "Discard unsaved changes?",
    disabled = false,
    as = "div",
    class: className = "",
    keepEditingBtn = $bindable(),
    onDiscard,
    onKeepEditing,
  }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      if (!disabled) onKeepEditing();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<svelte:element
  this={as}
  class={["flex flex-wrap items-center gap-2 font-ui text-ui", className]}
  role="group"
  aria-labelledby={labelId}
  onkeydown={handleKeydown}
>
  <span id={labelId} class="text-muted">{message}</span>
  <button
    type="button"
    class="btn btn-small btn-danger"
    aria-disabled={disabled || undefined}
    onclick={() => {
      if (!disabled) onDiscard();
    }}
  >
    Discard
  </button>
  <button
    bind:this={keepEditingBtn}
    type="button"
    class="btn btn-small btn-quiet"
    aria-disabled={disabled || undefined}
    onclick={() => {
      if (!disabled) onKeepEditing();
    }}
  >
    Keep editing
  </button>
</svelte:element>
