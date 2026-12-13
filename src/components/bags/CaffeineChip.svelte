<script lang="ts">
  import { route } from "../../lib/client";
  import { CAFFEINE_LABEL, caffeineSummary } from "../../lib/ui";
  import type { CaffeineLevel } from "../../shared/schemas";

  interface Props {
    caffeine: CaffeineLevel;
    decafMethod?: string | null;
    lowCafReason?: string | null;
    compact?: boolean;
    href?: string;
    class?: string;
  }

  let { caffeine, decafMethod = null, lowCafReason = null, compact = false, href, class: className }: Props = $props();
  const summary = $derived(caffeineSummary({ caffeine, decaf_method: decafMethod, low_caf_reason: lowCafReason }));
  const label = $derived(compact ? CAFFEINE_LABEL[caffeine] : summary);
  const cls = $derived(["chip border border-line bg-sunken text-ink font-medium", className].filter(Boolean).join(" "));
</script>

{#if summary}{#if href}<a
      data-tag-item
      class={`${cls} no-underline hover:underline`}
      href={route(href)}
      title={compact ? summary : undefined}
    >
      {label}
    </a>{:else}<span class={cls} title={compact ? summary : undefined}>
      {label}
    </span>{/if}{/if}
