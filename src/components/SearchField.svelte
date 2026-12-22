<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";

  let { value = $bindable(""), class: className = "", ...rest }: HTMLInputAttributes = $props();
</script>

<span class={`relative flex max-w-sm min-w-[min(12rem,100%)] flex-[1_1_14rem] items-center ${className}`}>
  <span class="pointer-events-none absolute left-3 inline-flex text-muted"><Icon name="magnifying-glass" size={16} /></span>
  <input class="field field-small w-full pl-9" type="search" data-search-input bind:value {...rest} />
</span>
