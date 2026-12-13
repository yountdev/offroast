<script lang="ts">
  import Icon from "../Icon.svelte";
  import { formatDate } from "../../lib/ui";

  let { since = null }: { since?: string | null } = $props();
  const title = $derived(since ? `Frozen in single doses since ${formatDate(since)}` : "Frozen in single doses");
</script>

<span class="chip tone-purple self-stretch px-[0.35rem]" role="img" aria-label={title} {title}>
  <Icon name="test-tube" size={14} />
</span>
