<script lang="ts">
  import { actions, route } from "../../lib/client";
  import { reloadWithToast } from "../../lib/toast";
  import { formatMoney, moneyInput, parseMoney } from "../../shared/cost";
  import type { OrderListItem, SubscriptionView } from "../../lib/db/pricing";
  import Picker from "../bags/Picker.svelte";

  let {
    subscriptions,
    orders,
    sellers,
  }: { subscriptions: SubscriptionView[]; orders: OrderListItem[]; sellers: string[] } = $props();

  type Draft = { seller: string | null; bags: string; price: string; shipping: string; tax: string };
  const blank: Draft = { seller: null, bags: "2", price: "", shipping: "", tax: "" };
  let editing = $state<number | "new" | null>(null);
  let draft = $state<Draft>({ ...blank });
  let busy = $state(false);
  let error = $state("");
  let confirmDelete = $state<number | null>(null);
  let showAllOrders = $state(false);
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  const shownOrders = $derived(showAllOrders ? orders : orders.slice(0, 12));

  function billing(sub: SubscriptionView) {
    const extras = [
      sub.shipping_cents && `${formatMoney(sub.shipping_cents, { whole: true })} shipping`,
      sub.tax_cents && `${formatMoney(sub.tax_cents, { whole: true })} tax`,
    ].filter(Boolean);
    return `${sub.bags_per_box} bags per box, ${formatMoney(sub.price_cents, { whole: true })}${extras.length ? " plus " + extras.join(" and ") : " all-in"}`;
  }

  function edit(sub: SubscriptionView | null) {
    error = "";
    confirmDelete = null;
    editing = sub ? sub.id : "new";
    draft = sub
      ? {
          seller: sub.seller,
          bags: String(sub.bags_per_box),
          price: moneyInput(sub.price_cents),
          shipping: moneyInput(sub.shipping_cents || null),
          tax: moneyInput(sub.tax_cents || null),
        }
      : { ...blank };
  }

  async function run(work: () => Promise<{ error?: { message: string } }>, message: string) {
    busy = true;
    error = "";
    const res = await work();
    busy = false;
    if (res.error) {
      error = res.error.message;
      return;
    }
    reloadWithToast({ message });
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const seller = draft.seller?.trim();
    const bags = Number(draft.bags);
    const [price, shipping, tax] = [draft.price, draft.shipping, draft.tax].map(parseMoney);
    if (!seller) return void (error = "Name the seller you subscribe to.");
    if (!Number.isInteger(bags) || bags < 1 || bags > 50) return void (error = "Bags per box needs to be a whole number from 1 to 50.");
    if (price == null) return void (error = "Enter the price per box, like 32 or 32.50.");
    if (shipping === undefined || tax === undefined) return void (error = "Shipping and tax need to be amounts like 6 or 6.50.");
    const fields = { seller, bags_per_box: bags, price_cents: price, shipping_cents: shipping ?? 0, tax_cents: tax ?? 0 };
    const id = editing;
    void run(
      () => (id === "new" ? actions.pricing.createSubscription({ ...fields, active: true }) : actions.pricing.updateSubscription({ id: id!, ...fields })),
      id === "new" ? `Added ${seller}.` : "Saved. Future boxes use the new price.",
    );
  }
</script>

<section class="settings-section">
  <h2>Subscriptions</h2>
  <p class="settings-intro">
    A subscription fills in a box when you add a bag from it. It never adds orders by itself, since a box can be late, skipped or bigger than
    usual. Changing a price only affects future boxes.
  </p>
  <ul class="settings-panel">
    {#each subscriptions as sub (sub.id)}<li class="settings-row settings-row-wrap">
        {#if editing === sub.id}{@render form()}{:else}
          <div class="settings-row-text">
            <span class="settings-row-title">
              {sub.seller}{#if !sub.active}<span class="muted font-normal">, paused</span>{/if}
            </span>
            <span class="settings-row-hint">{billing(sub)}</span>
            {#if sub.boxes.length > 0}<span class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[0.85rem]">
                {#each sub.boxes.slice(0, 6) as box (box.id)}<a href={route(`/orders/${box.id}`)} title={box.summary}>
                    {box.label.replace(`${sub.seller} box, `, "")}{box.open ? " (open)" : ""}
                  </a>{/each}
              </span>{/if}
          </div>
          <div class="settings-row-control">
            <button type="button" class="row-action" disabled={busy} onclick={() => edit(sub)}>Edit</button>
            <button
              type="button"
              class="row-action"
              disabled={busy}
              onclick={() => run(() => actions.pricing.updateSubscription({ id: sub.id, active: !sub.active }), sub.active ? `Paused ${sub.seller}.` : `Resumed ${sub.seller}.`)}
            >
              {sub.active ? "Pause" : "Resume"}
            </button>
            {#if sub.boxes.length === 0}
              {#if confirmDelete === sub.id}
                <button type="button" class="row-action row-action-danger" disabled={busy} onclick={() => run(() => actions.pricing.deleteSubscription({ id: sub.id }), `Removed ${sub.seller}.`)}>
                  Remove
                </button>
              {:else}
                <button type="button" class="row-action" disabled={busy} onclick={() => (confirmDelete = sub.id)}>Remove</button>
              {/if}
            {/if}
          </div>
        {/if}
      </li>{/each}
    <li class="settings-row settings-row-wrap">
      {#if editing === "new"}{@render form()}{:else}
        <div class="settings-row-text">
          <span class="settings-row-hint">{subscriptions.length ? "Subscribe somewhere else too?" : "No subscriptions yet."}</span>
        </div>
        <div class="settings-row-control">
          <button type="button" class="btn btn-small" onclick={() => edit(null)}>Add subscription</button>
        </div>
      {/if}
    </li>
  </ul>
  {#if error && editing === null}<p class="note note-error mt-2" role="alert">{error}</p>{/if}
</section>

<section class="settings-section">
  <h2>Orders</h2>
  <p class="settings-intro">
    Every price lives on an order. Start one from the Order field when you add a bag. Empty orders still count as spending until you delete
    them.
  </p>
  {#if orders.length === 0}<p class="muted font-ui text-[0.9rem]">No orders yet.</p>{:else}
    <ul class="settings-panel">
      {#each shownOrders as o (o.id)}<li class="settings-row">
          <div class="settings-row-text">
            <a href={route(`/orders/${o.id}`)} class="settings-row-title">{o.label}</a>
            <span class="settings-row-hint">{o.summary}{o.open && o.bags > 0 ? ", open" : ""}</span>
          </div>
        </li>{/each}
    </ul>
    {#if orders.length > 12}<button type="button" class="row-action mt-2" onclick={() => (showAllOrders = !showAllOrders)}>
        {showAllOrders ? "Show fewer" : `Show all ${orders.length}`}
      </button>{/if}
  {/if}
</section>

{#snippet form()}
  <form class="grid w-full gap-3" onsubmit={save} novalidate>
    <div class="grid gap-3 min-[420px]:grid-cols-[minmax(0,1fr)_8rem]">
      <Picker label="Seller" options={sellerOptions} placeholder="Shoebox, Airworks…" bind:value={draft.seller} />
      <label class="stack">
        Bags per box
        <input class="field tabular-nums" inputmode="numeric" bind:value={draft.bags} />
      </label>
    </div>
    <div class="grid grid-cols-3 gap-3">
      <label class="stack">
        Price per box ($)
        <input class="field tabular-nums" inputmode="decimal" bind:value={draft.price} placeholder="32" />
      </label>
      <label class="stack">
        Shipping ($)
        <input class="field tabular-nums" inputmode="decimal" bind:value={draft.shipping} placeholder="0" />
      </label>
      <label class="stack">
        Tax ($)
        <input class="field tabular-nums" inputmode="decimal" bind:value={draft.tax} placeholder="0" />
      </label>
    </div>
    <small class="muted">
      Leave shipping and tax empty if the box price is all-in. If a box includes an add-on, like a decaf bag, count it in the bags and the
      price, and give its bags item prices so each one carries its own cost.
    </small>
    {#if error}<p class="note note-error" role="alert">{error}</p>{/if}
    <div class="flex gap-2">
      <button type="submit" class="btn btn-small" disabled={busy}>{busy ? "Saving…" : editing === "new" ? "Add subscription" : "Save"}</button>
      <button type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={() => ((editing = null), (error = ""))}>Cancel</button>
    </div>
  </form>
{/snippet}
