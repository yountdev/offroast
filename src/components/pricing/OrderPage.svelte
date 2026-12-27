<script lang="ts">
  import { actions, navigate, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast, reloadWithToast } from "../../lib/toast";
  import { formatDate, formatGrams, plural } from "../../lib/ui";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { formatMoney, moneyInput, orderPartsError, parseMoney } from "../../shared/cost";
  import type { OrderView } from "../../lib/db/pricing";
  import Picker from "../bags/Picker.svelte";
  import DateInput from "../DateInput.svelte";
  import FormError from "../FormError.svelte";

  const errorId = "order-error";

  let { order, sellers = [], today }: { order: OrderView | null; sellers?: string[]; today: string } = $props();

  type Draft = { seller: string | null; date: string; total: string; items: string; shipping: string; tax: string; discount: string; note: string };
  const emptyDraft: Draft = { seller: null, date: "", total: "", items: "", shipping: "", tax: "", discount: "", note: "" };

  let editing = $state(false);
  let busy = $state(false);
  let error = $state("");
  let invalid = $state<string | null>(null);
  let confirmDelete = $state(false);
  let confirmDiscard = $state(false);
  let allowUnload = $state(false);
  let draft = $state<Draft>({ ...emptyDraft });
  let initialDraft = $state<Draft>({ ...emptyDraft });
  let editOrderBtn = $state<HTMLButtonElement>();
  let editFormEl = $state<HTMLFormElement>();
  let cancelBtn = $state<HTMLButtonElement>();
  let keepEditingBtn = $state<HTMLButtonElement>();
  let deleteOrderBtn = $state<HTMLButtonElement>();
  let keepDeleteBtn = $state<HTMLButtonElement>();
  const sellerOptions = $derived(sellers.map((name) => ({ name })));

  const dirty = $derived(
    editing &&
      ((draft.seller ?? "") !== (initialDraft.seller ?? "") ||
        draft.date !== initialDraft.date ||
        draft.total !== initialDraft.total ||
        draft.items !== initialDraft.items ||
        draft.shipping !== initialDraft.shipping ||
        draft.tax !== initialDraft.tax ||
        draft.discount !== initialDraft.discount ||
        draft.note !== initialDraft.note),
  );

  $effect(() => {
    if (!dirty) confirmDiscard = false;
  });

  $effect(() => guardUnsavedChanges(() => dirty && !allowUnload));

  function startEdit() {
    if (!order) return;
    const next: Draft = {
      seller: order.seller,
      date: order.ordered_on,
      total: moneyInput(order.total_cents),
      items: moneyInput(order.items_cents),
      shipping: moneyInput(order.shipping_cents || null),
      tax: moneyInput(order.tax_cents || null),
      discount: moneyInput(order.discount_cents || null),
      note: order.note ?? "",
    };
    draft = { ...next };
    initialDraft = { ...next };
    error = "";
    invalid = null;
    confirmDelete = false;
    confirmDiscard = false;
    allowUnload = false;
    editing = true;
    void focusFirstAfterTick(() => editFormEl);
  }

  function closeEdit() {
    confirmDiscard = false;
    editing = false;
    void restoreFocus(() => editOrderBtn);
  }

  function cancelEdit() {
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      confirmDelete = false;
      void focusAfterTick(() => keepEditingBtn);
      return;
    }
    closeEdit();
  }

  function dismissDiscard() {
    confirmDiscard = false;
    void restoreFocus(() => cancelBtn);
  }

  function startDelete() {
    confirmDiscard = false;
    confirmDelete = true;
    void focusAfterTick(() => keepDeleteBtn);
  }

  function cancelDelete() {
    confirmDelete = false;
    void restoreFocus(() => deleteOrderBtn);
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!order) return;
    const fail = (field: string, message: string) => {
      invalid = field;
      error = message;
      document.getElementById(`order-${field}`)?.focus();
    };
    const total = parseMoney(draft.total);
    if (total === null) return fail("total", "Enter what the order cost in total.");
    if (total === undefined) return fail("total", "Total needs to be an amount like 64 or 64.50, with no minus sign.");
    const fields = ["items", "shipping", "tax", "discount"] as const;
    const [items, shipping, tax, discount] = fields.map((f) => parseMoney(draft[f]));
    const bad = [items, shipping, tax, discount].findIndex((v) => v === undefined);
    if (bad >= 0) return fail(fields[bad], `${["Items", "Shipping", "Tax", "Discount"][bad]} needs to be an amount like 6 or 6.50.`);
    const parts = orderPartsError(total, shipping ?? 0, tax ?? 0, discount ?? 0);
    if (parts) return fail("shipping", parts);
    busy = true;
    error = "";
    invalid = null;
    const res = await actions.pricing.updateOrder({
      id: order.id,
      seller: order.box ? undefined : draft.seller?.trim() || null,
      ordered_on: draft.date || order.ordered_on,
      total_cents: total,
      items_cents: items ?? null,
      shipping_cents: shipping ?? 0,
      tax_cents: tax ?? 0,
      discount_cents: discount ?? 0,
      note: draft.note,
    });
    busy = false;
    if (res.error) return void (error = res.error.message);
    confirmDiscard = false;
    allowUnload = true;
    reloadWithToast({ message: "Order saved." });
  }

  async function remove() {
    if (!order) return;
    busy = true;
    const res = await actions.pricing.deleteOrder({ id: order.id });
    busy = false;
    if (res.error) return void (error = res.error.message);
    confirmDiscard = false;
    allowUnload = true;
    queueToast({ message: "Order deleted. Its bags no longer have a price." });
    navigate("/settings/prices");
  }
</script>

{#if order}
  <div class="max-w-3xl">
    <div class="page-head">
      <div>
        <h1 class="page-title">{order.title}</h1>
        <p class="muted m-0 mt-1 font-ui text-ui">
          {order.box ? "Subscription box" : "One-off order"}, {formatDate(order.ordered_on)}
        </p>
      </div>
      {#if !editing}<button bind:this={editOrderBtn} type="button" class="btn btn-quiet btn-small" onclick={startEdit}>Edit order</button>{/if}
    </div>

    <section class="mb-6 overflow-hidden rounded-md border border-line bg-surface font-ui">
      <div class="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
        <h2 class="panel-heading">Bags</h2>
        <span class="muted text-label">
          {#if order.bags.length === 0}No bags{:else}{order.missing > 0 ? `${order.bags.length} of ${order.expected} bags added` : plural(order.bags.length, "bag")}, split by {order.split}{/if}
        </span>
      </div>
      {#if order.bags.length === 0}
        <p class="muted m-0 px-5 pb-4 text-ui">
          No bags in this order. It still counts as spending; delete it if it shouldn’t.
        </p>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-ui">
            <thead>
              <tr class="text-left text-label text-muted">
                <th scope="col" class="px-5 py-2 font-normal">Coffee</th>
                <th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Weight</th>
                {#if order.split === "item price"}<th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Price</th>{/if}
                <th scope="col" class="px-2 py-2 text-right font-normal">Share</th>
                <th scope="col" class="px-5 py-2 text-right font-normal">Per 100g</th>
              </tr>
            </thead>
            <tbody>
              {#each order.bags as bag (bag.id)}<tr class="border-t border-line">
                  <td class="px-5 py-2.5">
                    <a href={route(`/bags/${bag.id}`)} class="inline-flex min-h-7 items-center font-medium text-ink pointer-coarse:min-h-11">{bag.name}</a>
                    {#if bag.roaster && bag.name !== bag.roaster}<span class="block text-label text-muted">{bag.roaster}</span>{/if}
                  </td>
                  <td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell">{formatGrams(bag.amount_g)}</td>
                  {#if order.split === "item price"}<td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell">
                      {formatMoney(bag.item_cents ?? 0)}
                    </td>{/if}
                  <td class="px-2 py-2.5 text-right font-medium">{formatMoney(bag.cost_cents)}</td>
                  <td class="px-5 py-2.5 text-right text-muted">
                    {bag.cost_per_100g_cents === null ? "" : formatMoney(bag.cost_per_100g_cents)}
                  </td>
                </tr>{/each}
              {#if order.missing > 0}<tr class="border-t border-dashed border-line text-muted">
                  <td class="px-5 py-2.5">
                    {plural(order.missing, "bag")} not added yet
                    <span class="block text-label">Held back so the bags already added don’t look expensive.</span>
                  </td>
                  <td class="hidden sm:table-cell"></td>
                  {#if order.split === "item price"}<td class="hidden sm:table-cell"></td>{/if}
                  <td class="px-2 py-2.5 text-right">{formatMoney(order.missing_cents)}</td>
                  <td class="px-5 py-2.5"></td>
                </tr>{/if}
            </tbody>
          </table>
        </div>
      {/if}
      {#if order.missing > 0 || !order.box}<div class="border-t border-line px-5 py-3">
          <a href={route(`/add?order=${order.id}`)} class="inline-flex min-h-7 items-center text-ui pointer-coarse:min-h-11">Add a bag to this order</a>
        </div>{/if}
    </section>

    {#if editing}
      <form bind:this={editFormEl} class="mb-6 grid gap-3 rounded-md border border-line bg-surface px-5 py-4" onsubmit={save} novalidate>
        <h2 class="panel-heading">Edit order</h2>
        <div class="grid gap-3 *:min-w-0 sm:grid-cols-2">
          {#if !order.box}<Picker label="Seller" options={sellerOptions} placeholder="Shop or roaster you paid" bind:value={draft.seller} />{/if}
          <label class="stack">
            {order.box ? "Box month" : "Order date"}
            <DateInput class="field pr-2" max={today} bind:value={draft.date} />
          </label>
        </div>
        <div class="grid grid-cols-2 gap-3 *:min-w-0 sm:grid-cols-5">
          <label class="stack">
            Total ($)
            <input id="order-total" class="field" inputmode="decimal" bind:value={draft.total} {...fieldErrorAttrs(Boolean(error) && invalid === "total", errorId)} />
          </label>
          <label class="stack">
            Items ($)
            <input id="order-items" class="field" inputmode="decimal" bind:value={draft.items} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "items", errorId)} />
          </label>
          <label class="stack">
            Shipping ($)
            <input id="order-shipping" class="field" inputmode="decimal" bind:value={draft.shipping} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "shipping", errorId)} />
          </label>
          <label class="stack">
            Tax ($)
            <input id="order-tax" class="field" inputmode="decimal" bind:value={draft.tax} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "tax", errorId)} />
          </label>
          <label class="stack">
            Discount ($)
            <input id="order-discount" class="field" inputmode="decimal" bind:value={draft.discount} placeholder="Optional" {...fieldErrorAttrs(Boolean(error) && invalid === "discount", errorId)} />
          </label>
        </div>
        <small class="muted">The total is what your card was charged. Any gap shows as other fees.</small>
        <label class="stack">
          Note
          <input class="field" bind:value={draft.note} placeholder="Optional" />
        </label>
        <FormError id={errorId} message={error} />
        <div class="flex flex-wrap items-center justify-between gap-3">
          {#if confirmDiscard}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <div
              class="flex flex-wrap items-center gap-2 font-ui text-ui"
              role="group"
              aria-labelledby="order-discard-label"
              onkeydown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  dismissDiscard();
                }
              }}
            >
              <span id="order-discard-label" class="text-muted">Discard unsaved changes?</span>
              <button type="button" class="btn btn-small btn-danger" disabled={busy} onclick={closeEdit}>Discard</button>
              <button bind:this={keepEditingBtn} type="button" class="btn btn-small btn-quiet" disabled={busy} onclick={dismissDiscard}>Keep editing</button>
            </div>
          {:else}
            <div class="flex gap-2">
              <button type="submit" class="btn" disabled={busy}>{busy ? "Saving…" : "Save order"}</button>
              <button bind:this={cancelBtn} type="button" class="btn btn-quiet" disabled={busy} onclick={cancelEdit}>Cancel</button>
            </div>
          {/if}
          {#if confirmDelete}
            <span class="flex items-center gap-2 font-ui text-ui">
              Delete this order?
              <button type="button" class="btn btn-small btn-danger" disabled={busy} onclick={remove}>Delete</button>
              <button bind:this={keepDeleteBtn} type="button" class="btn btn-small btn-quiet" onclick={cancelDelete}>Keep</button>
            </span>
          {:else}
            <button bind:this={deleteOrderBtn} type="button" class="btn btn-small btn-danger" disabled={busy} onclick={startDelete}>Delete order</button>
          {/if}
        </div>
      </form>
    {:else}
      <section class="mb-6 rounded-md border border-line bg-surface px-5 py-4 font-ui">
        <h2 class="panel-heading mb-3">Charges</h2>
        <dl class="m-0 grid gap-1.5 text-ui">
          {#each order.lines as line (line.label)}<div class="flex justify-between gap-4" class:text-muted={line.muted}>
              <dt>{line.label}</dt>
              <dd class="m-0">{line.cents < 0 ? "−" + formatMoney(-line.cents) : formatMoney(line.cents)}</dd>
            </div>{/each}
          <div class="mt-1 flex justify-between gap-4 border-t border-line pt-2 font-semibold">
            <dt>Total charged</dt>
            <dd class="m-0">{formatMoney(order.total_cents)}</dd>
          </div>
        </dl>
        {#if order.note}<p class="muted m-0 mt-3 text-label">{order.note}</p>{/if}
      </section>
    {/if}
  </div>
{:else}
  <div class="page-head">
    <h1 class="page-title">Order not found</h1>
    <a href={route("/settings/prices")}>Prices</a>
  </div>
{/if}
