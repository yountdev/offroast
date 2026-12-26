<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  interface Props extends Omit<HTMLButtonAttributes, "children"> {
    label: string;
    context: string;
  }

  let { label, context, type = "button", class: className = "row-action", ...rest }: Props = $props();
  const detail = $derived(context.trim());
</script>

<button {type} class={className} {...rest}>{label}{#if detail}<span class="sr-only">{" "}{detail}</span>{/if}</button>
