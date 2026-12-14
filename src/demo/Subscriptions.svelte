<script lang="ts">
  import { route } from "../lib/client";
  import { formatMoney } from "../shared/cost";
  import type { SubscriptionView } from "./pricing";
  let { subscriptions }: { subscriptions: SubscriptionView[] } = $props();
  function billing(sub: SubscriptionView) {
    const extras = [
      sub.shipping_cents && `${formatMoney(sub.shipping_cents, { whole: true })} shipping`,
      sub.tax_cents && `${formatMoney(sub.tax_cents, { whole: true })} tax`,
    ].filter(Boolean);
    return `${sub.bags_per_box} bags per box, ${formatMoney(sub.price_cents, { whole: true })}${extras.length ? " plus " + extras.join(" and ") : " all-in"}`;
  }
</script>

<section class="settings-section">
  <h2>Subscriptions</h2>
  <p class="settings-intro">
    A subscription fills in a box when you add a bag from it. It never adds orders by itself, since a box can be late, skipped or bigger
    than usual. Changing a price only affects future boxes.
  </p>
  <ul class="settings-panel">
    {#each subscriptions as sub}<li class="settings-row settings-row-wrap">
        <div class="settings-row-text">
          <span class="settings-row-title">{sub.seller}</span>
          <span class="settings-row-hint">{billing(sub)}</span>
          {#if sub.boxes.length > 0}<span class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[0.85rem]">
              {#each sub.boxes as box}<a href={route(`/orders/${box.id}`)} title={box.summary}>
                  {box.label.replace(`${sub.seller} box, `, "")}{box.open ? " (open)" : ""}
                </a>{/each}
            </span>{/if}
        </div>
        <div class="settings-row-control">
          <span class="chip">{sub.active ? "Active" : "Paused"}</span>
        </div>
      </li>{/each}
  </ul>
  <p class="muted mt-3 font-ui text-[0.82rem]">Preview: adding and editing subscriptions isn’t in the demo yet.</p>
</section>
