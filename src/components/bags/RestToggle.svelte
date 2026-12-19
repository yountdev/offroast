<script lang="ts">
  import RestLegend from "./RestLegend.svelte";

  let { legend = true }: { legend?: boolean } = $props();
</script>

{#if legend}<RestLegend class="max-sm:order-last max-sm:w-full" />{/if}
<button type="button" role="switch" data-rest-toggle aria-checked="true" class="view-switch">
  <span data-rest-toggle-track class="view-switch-track" aria-hidden="true">
    <span data-rest-toggle-knob class="view-switch-knob"></span>
  </span>
  Rest windows
</button>
