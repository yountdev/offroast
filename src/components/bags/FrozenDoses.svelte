<script lang="ts">
  import Icon from "../Icon.svelte";
  import { formatDate } from "../../lib/ui";

  let { since = null }: { since?: string | null } = $props();
  const title = $derived(since ? `Frozen as doses since ${formatDate(since)}` : "Frozen as doses");
</script>

<span class="chip tone-purple min-h-[calc(1.5em+0.2rem)] self-stretch px-[0.35rem]" role="img" aria-label={title} {title}>
  <Icon name="test-tube" size={14} />
</span>
