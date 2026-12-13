<script lang="ts">
  import Icon from "../Icon.svelte";
  import { formatDate } from "../../lib/ui";

  let { since = null }: { since?: string | null } = $props();
  const title = $derived(since ? `Frozen in single doses since ${formatDate(since)}` : "Frozen in single doses");
</script>

<span class="chip border border-line bg-sunken font-medium text-ink" {title}>
  <span class="tone-purple inline-flex text-tone-fg"><Icon name="snowflake" size={14} /></span>Single-dose
</span>
