<script lang="ts">
  import { route } from "../lib/client";
  import { formatDate, formatGrams, plural } from "../lib/ui";
  import { formatMoney } from "../shared/cost";
  import type { OrderView } from "./pricing";
  let { order }: { order: OrderView | null } = $props();
</script>

{#if order}
  <div class="max-w-3xl">
    <div class="page-head">
      <div>
        <h1 class="page-title">{order.title}</h1>
        <p class="muted m-0 mt-1 font-ui text-[0.9rem]">
          {order.box ? "Subscription box" : "One-off order"}, {formatDate(order.ordered_on)}
        </p>
      </div>
      <a href={route("/settings/subscriptions")} class="btn btn-quiet btn-small">Subscriptions</a>
    </div>

    <section class="mb-6 overflow-hidden rounded-md border border-line bg-surface font-ui">
      <div class="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
        <h2 class="m-0 text-[1.05rem] font-semibold">Bags</h2>
        <span class="muted text-[0.82rem]">
          {order.missing > 0 ? `${order.bags.length} of ${order.expected} bags added` : plural(order.bags.length, "bag")}, split by {order.split}
        </span>
      </div>
      <table class="w-full border-collapse text-[0.9rem]">
        <thead>
          <tr class="text-left text-[0.8rem] text-muted">
            <th scope="col" class="px-5 py-2 font-normal">Coffee</th>
            <th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Weight</th>
            {#if order.split === "item price"}<th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Price</th>{/if}
            <th scope="col" class="px-2 py-2 text-right font-normal">Share</th>
            <th scope="col" class="px-5 py-2 text-right font-normal">Per 100 g</th>
          </tr>
        </thead>
        <tbody>
          {#each order.bags as bag}<tr class="border-t border-line">
              <td class="px-5 py-2.5">
                <a href={route(`/bags/${bag.id}`)} class="font-medium text-ink">{bag.name}</a>
                {#if bag.roaster}<span class="block text-[0.82rem] text-muted">{bag.roaster}</span>{/if}
              </td>
              <td class="hidden px-2 py-2.5 text-right tabular-nums text-muted sm:table-cell">{formatGrams(bag.amount_g)}</td>
              {#if order.split === "item price"}<td class="hidden px-2 py-2.5 text-right tabular-nums text-muted sm:table-cell">
                  {formatMoney(bag.item_cents ?? 0)}
                </td>{/if}
              <td class="px-2 py-2.5 text-right font-medium tabular-nums">{formatMoney(bag.cost_cents)}</td>
              <td class="px-5 py-2.5 text-right tabular-nums text-muted">
                {bag.cost_per_100g_cents === null ? "" : formatMoney(bag.cost_per_100g_cents)}
              </td>
            </tr>{/each}
          {#if order.missing > 0}<tr class="border-t border-dashed border-line text-muted">
              <td class="px-5 py-2.5" colspan={order.split === "item price" ? 3 : 2}>
                {plural(order.missing, "bag")} not added yet
                <span class="block text-[0.82rem]">Held back so the bags already added don’t look expensive.</span>
              </td>
              <td class="px-2 py-2.5 text-right tabular-nums">{formatMoney(order.missing_cents)}</td>
              <td class="px-5 py-2.5"></td>
            </tr>{/if}
        </tbody>
      </table>
    </section>

    <section class="mb-6 rounded-md border border-line bg-surface px-5 py-4 font-ui">
      <h2 class="mt-0 mb-3 text-[1.05rem] font-semibold">Charges</h2>
      <dl class="m-0 grid gap-1.5 text-[0.9rem]">
        {#each order.lines as line}<div class="flex justify-between gap-4" class:text-muted={line.muted}>
            <dt>{line.label}</dt>
            <dd class="m-0 tabular-nums">{line.cents < 0 ? "−" + formatMoney(-line.cents) : formatMoney(line.cents)}</dd>
          </div>{/each}
        <div class="mt-1 flex justify-between gap-4 border-t border-line pt-2 font-semibold">
          <dt>Total charged</dt>
          <dd class="m-0 tabular-nums">{formatMoney(order.total_cents)}</dd>
        </div>
      </dl>
      {#if order.note}<p class="muted m-0 mt-3 text-[0.85rem]">{order.note}</p>{/if}
    </section>
    <p class="muted font-ui text-[0.82rem]">Preview: editing orders isn’t in the demo yet.</p>
  </div>
{:else}
  <div class="page-head">
    <h1 class="page-title">Order not found</h1>
    <a href={route("/settings/subscriptions")}>Subscriptions</a>
  </div>
{/if}
