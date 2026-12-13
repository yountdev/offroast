<script lang="ts">
  import { route } from "../../lib/client";
  import { STATE_LABEL, STATE_TONE } from "../../lib/ui";
  import type { BagState } from "../../shared/rest";

  interface Props {
    state: BagState;
    href?: string;
  }

  let { state, href }: Props = $props();
  const cls = $derived(`chip tone-${STATE_TONE[state]}`);
</script>

{#if href}<a class={`${cls} no-underline hover:underline`} href={route(href)}>{STATE_LABEL[state]}</a>{:else}<span class={cls}>
    {STATE_LABEL[state]}
  </span>{/if}
