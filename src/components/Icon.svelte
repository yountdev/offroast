<script lang="ts" module>
  export type { IconName } from "../shared/icons";
</script>

<script lang="ts">
  import { ICONS, type IconName } from "../shared/icons";

  let { name, size = 18 }: { name: IconName; size?: number } = $props();
</script>

<svg
  aria-hidden="true"
  viewBox="0 0 256 256"
  width={size}
  height={size}
  fill="currentColor"
  class="inline-block shrink-0"
  data-icon={name}
><path d={ICONS[name]} /></svg>
