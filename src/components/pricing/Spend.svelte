<script lang="ts">
  import { route } from "../../lib/client";
  import { plural } from "../../lib/ui";
  import { formatMoney } from "../../shared/cost";
  import type { SpendView } from "../../lib/db/pricing";
  let { spend }: { spend: SpendView } = $props();
  const maxMonth = $derived(Math.max(1, ...spend.months.map((m) => m.cents)));
  const maxSeller = $derived(Math.max(1, ...spend.sellers.map((s) => s.cents)));
  const maxRoaster = $derived(Math.max(1, ...spend.roasters.map((r) => r.per100)));
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const whole = (cents: number) => formatMoney(Math.round(cents / 100) * 100, { whole: true });
</script>

<section class="mb-8 rounded-md border border-line bg-surface px-5 py-4 font-ui" aria-labelledby="spend-title">
  <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
    <h2 id="spend-title" class="m-0 text-[1.05rem] font-semibold">Spending in {spend.year}</h2>
    {#if spend.unpriced > 0}<span class="muted text-[0.82rem]">
        {plural(spend.unpriced, "bag")} from {spend.year} without a price left out
      </span>{/if}
  </div>

  {#if spend.orders === 0}
    <p class="muted m-0 text-[0.9rem]">
      No orders in {spend.year} yet. Choose an order when you add a bag, or set up a subscription in
      <a href={route("/settings/prices")}>Settings</a>.
    </p>
  {:else}

  <dl class="m-0 mb-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
    <div>
      <dt class="text-[0.82rem] text-muted">Spent</dt>
      <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold tabular-nums">{whole(spend.total)}</dd>
      <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">{plural(spend.orders, "order")}</dd>
    </div>
    <div>
      <dt class="text-[0.82rem] text-muted">Average per 100 g</dt>
      <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold tabular-nums">{formatMoney(spend.per100)}</dd>
      <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">Priced bags only</dd>
    </div>
    <div>
      <dt class="text-[0.82rem] text-muted">Shipping and tax</dt>
      <dd class="m-0 mt-1 text-[1.4rem] leading-tight font-bold tabular-nums">{pct(spend.extrasShare)}</dd>
      <dd class="m-0 mt-0.5 text-[0.8rem] text-muted">of everything spent</dd>
    </div>
    {#if spend.best}<div>
        <dt class="text-[0.82rem] text-muted">Best value</dt>
        <dd class="m-0 mt-1 text-[0.95rem] leading-tight font-semibold">
          <a href={route(`/bags/${spend.best.id}`)} class="text-ink">{spend.best.name}</a>
        </dd>
        <dd class="m-0 mt-0.5 text-[0.8rem] text-muted tabular-nums">{formatMoney(spend.best.cost_per_100g_cents ?? 0)} / 100 g</dd>
      </div>{/if}
  </dl>

  <h3 class="mt-0 mb-2 text-[0.9rem] font-semibold">Per month</h3>
  <ol class="m-0 mb-6 flex h-36 list-none items-end gap-1.5 p-0" aria-label="Spend per month">
    {#each spend.months as m}<li class="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
        <span class="text-[0.72rem] text-muted tabular-nums">{m.cents ? whole(m.cents) : ""}</span>
        <span
          class="w-full max-w-10 rounded-t-[3px]"
          style={`height: ${(m.cents / maxMonth) * 75}%; min-height: ${m.cents ? 3 : 1}px; background: ${m.cents ? "var(--color-accent)" : "var(--color-line)"}`}
        ></span>
        <span class="text-[0.75rem] text-muted"><span class="sr-only">{m.label}: {formatMoney(m.cents)}</span><span aria-hidden="true">{m.label}</span></span>
      </li>{/each}
  </ol>

  <div class="mb-6 grid gap-6 sm:grid-cols-2">
    <div>
      <h3 class="mt-0 mb-2 text-[0.9rem] font-semibold">By seller</h3>
      <div class="grid gap-[0.15rem]">
        {#each spend.sellers.slice(0, 8) as s}<div class="grid grid-cols-[minmax(5.5rem,7.5rem)_1fr] items-center gap-3 px-1.5 py-[0.3rem] text-[0.88rem]">
            <span class="truncate">{s.name}</span>
            <span class="flex items-center gap-2">
              <span class="h-[0.7rem] min-w-[4px] rounded-r-[3px]" style={`width: ${(s.cents / maxSeller) * 100}%; background: var(--color-accent)`}></span>
              <span class="text-[0.82rem] tabular-nums text-muted">{whole(s.cents)}</span>
            </span>
          </div>{/each}
      </div>
    </div>
    <div>
      <h3 class="mt-0 mb-2 text-[0.9rem] font-semibold">Cost per 100 g by roaster</h3>
      <div class="grid gap-[0.15rem]">
        {#each spend.roasters.slice(0, 8) as r}<div
            class="grid grid-cols-[minmax(5.5rem,7.5rem)_1fr] items-center gap-3 px-1.5 py-[0.3rem] text-[0.88rem]"
            title={plural(r.bags, "bag")}
          >
            <span class="truncate">{r.name}</span>
            <span class="flex items-center gap-2">
              <span class="h-[0.7rem] min-w-[4px] rounded-r-[3px]" style={`width: ${(r.per100 / maxRoaster) * 100}%; background: var(--color-accent)`}></span>
              <span class="text-[0.82rem] tabular-nums text-muted">{formatMoney(r.per100)}</span>
            </span>
          </div>{/each}
      </div>
    </div>
  </div>

  <h3 class="mt-0 mb-2 text-[0.9rem] font-semibold">Subscriptions against one-off orders</h3>
  <table class="w-full border-collapse text-[0.88rem]">
    <thead>
      <tr class="text-left text-[0.8rem] text-muted">
        <th scope="col" class="py-1.5 font-normal"><span class="sr-only">Kind</span></th>
        <th scope="col" class="px-2 py-1.5 text-right font-normal">Bags</th>
        <th scope="col" class="px-2 py-1.5 text-right font-normal">Per 100 g</th>
        <th scope="col" class="py-1.5 text-right font-normal">Shipping and tax</th>
      </tr>
    </thead>
    <tbody>
      {#each [["Subscription boxes", spend.box], ["One-off orders", spend.oneOff]] as const as [label, k]}<tr class="border-t border-line">
          <th scope="row" class="py-2 text-left font-medium">{label}</th>
          <td class="px-2 py-2 text-right tabular-nums">{k.bags}</td>
          <td class="px-2 py-2 text-right tabular-nums">{formatMoney(k.per100)}</td>
          <td class="py-2 text-right tabular-nums">{pct(k.extrasShare)}</td>
        </tr>{/each}
    </tbody>
  </table>
  {/if}
</section>
