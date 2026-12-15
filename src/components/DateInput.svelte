<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";

  type Props = Omit<HTMLInputAttributes, "type" | "value"> & {
    value?: string | null;
    ref?: HTMLInputElement;
    placeholder?: string;
  };

  let { value = $bindable(""), ref = $bindable(), placeholder = "Pick a date", class: className = "field", ...rest }: Props = $props();
</script>

<span class="date-field">
  <input bind:this={ref} type="date" class={className} bind:value {...rest} />
  {#if !value}<span class="date-field-placeholder" aria-hidden="true">{placeholder}</span>{/if}
</span>
