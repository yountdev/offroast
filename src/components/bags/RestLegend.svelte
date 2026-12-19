<script lang="ts">
  let { class: className = "" }: { class?: string } = $props();
</script>

<span
  data-rest-legend
  data-rest-slot
  aria-hidden="true"
  class={`inline-flex items-center gap-3 font-ui text-[0.82rem] text-muted ${className}`.trim()}
>
  <span class="inline-flex items-center gap-1.5"><span class="h-1.5 w-3 rounded-sm border border-rest-border bg-rest-ready"></span>Ready</span>
  <span class="inline-flex items-center gap-1.5"><span class="h-1.5 w-3 rounded-sm border border-rest-border bg-rest-peak"></span>Peak</span>
  <span class="inline-flex items-center gap-1.5"><span class="h-2.5 w-0.5 rounded-[1px] bg-ink"></span>Today</span>
</span>
