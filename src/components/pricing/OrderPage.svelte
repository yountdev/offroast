<script lang="ts">
  import { untrack } from "svelte";
  import { actions, navigate, route } from "../../lib/client";
  import { fieldErrorAttrs } from "../../lib/form-error";
  import { focusAfterTick, focusFirstAfterTick, restoreFocus } from "../../lib/focus";
  import { queueToast, reloadWithToast, showToast } from "../../lib/toast";
  import { formatDate, formatGrams, plural } from "../../lib/ui";
  import { guardUnsavedChanges } from "../../lib/unsaved";
  import { formatMoney, moneyInput, orderPartsError, parseMoney, safeOrderReturnPath } from "../../shared/cost";
  import type { OrderView, UnlinkedBag } from "../../lib/db/pricing";
  import type { UnlinkedBagsCursor } from "../../shared/schemas";
  import Picker from "../bags/Picker.svelte";
  import DateInput from "../DateInput.svelte";
  import FormError from "../FormError.svelte";
  import RowActionButton from "../RowActionButton.svelte";

  const errorId = "order-error";

  const UNLINKED_PAGE_SIZE = 25;

  let {
    order,
    sellers = [],
    hasUnlinkedBags = false,
    today,
    returnTo,
  }: {
    order: OrderView | null;
    sellers?: string[];
    hasUnlinkedBags?: boolean;
    today: string;
    returnTo?: string;
  } = $props();

  let currentOrder = $state(untrack(() => order));
  let hasUnlinked = $state(untrack(() => hasUnlinkedBags));
  let attachOpen = $state(false);
  let loadedOnce = $state(false);
  let loadingUnlinked = $state(false);
  let availableBags = $state<UnlinkedBag[]>([]);
  let hasMoreUnlinked = $state(false);
  let unlinkedCursor = $state<UnlinkedBagsCursor | null>(null);
  let unlinkedQuery = $state("");
  let selectedBagId = $state("");
  let bagBusy = $state(false);
  let bagError = $state("");
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  let unlinkedRequestId = 0;
  let trackedOrderId = untrack(() => order?.id ?? null);

  $effect(() => {
    const nextOrder = order;
    const nextHasUnlinked = hasUnlinkedBags;
    currentOrder = nextOrder;
    const nextId = nextOrder?.id ?? null;
    if (nextId !== trackedOrderId) {
      trackedOrderId = nextId;
      hasUnlinked = nextHasUnlinked;
      attachOpen = false;
      loadedOnce = false;
      loadingUnlinked = false;
      availableBags = [];
      hasMoreUnlinked = false;
      unlinkedCursor = null;
      unlinkedQuery = "";
      selectedBagId = "";
      bagError = "";
      clearTimeout(filterTimer);
      unlinkedRequestId++;
    } else if (!untrack(() => loadedOnce)) {
      hasUnlinked = nextHasUnlinked;
    }
  });
  $effect(() => () => {
    clearTimeout(filterTimer);
  });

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
  let bagsEl = $state<HTMLElement>();
  let attachSelect = $state<HTMLSelectElement>();
  let filterInput = $state<HTMLInputElement>();
  let addBagLink = $state<HTMLAnchorElement>();
  const sellerOptions = $derived(sellers.map((name) => ({ name })));
  const sortedAvailableBags = $derived.by(() => {
    const orderTime = currentOrder?.ordered_on ? Date.parse(`${currentOrder.ordered_on}T00:00:00Z`) : Number.NaN;
    const distance = (iso: string | null) => {
      if (!iso || Number.isNaN(orderTime)) return Number.POSITIVE_INFINITY;
      const t = Date.parse(`${iso}T00:00:00Z`);
      return Number.isNaN(t) ? Number.POSITIVE_INFINITY : Math.abs(t - orderTime);
    };
    return [...availableBags].sort((a, b) => {
      const diff = distance(a.roast_date) - distance(b.roast_date);
      if (diff) return diff;
      const dateCmp = (b.roast_date ?? "").localeCompare(a.roast_date ?? "");
      if (dateCmp !== 0) return dateCmp;
      return b.id - a.id;
    });
  });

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
    if (!currentOrder) return;
    const next: Draft = {
      seller: currentOrder.seller,
      date: currentOrder.ordered_on,
      total: moneyInput(currentOrder.total_cents),
      items: moneyInput(currentOrder.items_cents),
      shipping: moneyInput(currentOrder.shipping_cents || null),
      tax: moneyInput(currentOrder.tax_cents || null),
      discount: moneyInput(currentOrder.discount_cents || null),
      note: currentOrder.note ?? "",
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
    if (!currentOrder) return;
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
      id: currentOrder.id,
      seller: currentOrder.box ? undefined : draft.seller?.trim() || null,
      ordered_on: draft.date || currentOrder.ordered_on,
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
    if (!currentOrder) return;
    busy = true;
    const res = await actions.pricing.deleteOrder({ id: currentOrder.id });
    busy = false;
    if (res.error) return void (error = res.error.message);
    confirmDiscard = false;
    allowUnload = true;
    queueToast({ message: "Order deleted. Its bags no longer have a price." });
    navigate(safeOrderReturnPath(returnTo));
  }

  async function fetchUnlinkedBags({ reset }: { reset: boolean }) {
    if (!actions.pricing.unlinkedBags) return;
    const reqId = ++unlinkedRequestId;
    loadingUnlinked = true;
    bagError = "";
    const query = unlinkedQuery.trim();
    const res = await actions.pricing.unlinkedBags({
      limit: UNLINKED_PAGE_SIZE,
      cursor: reset ? null : unlinkedCursor,
      query: query || undefined,
    });
    if (reqId !== unlinkedRequestId) return;
    loadingUnlinked = false;
    if (res.error) {
      bagError = res.error.message;
      return;
    }
    const page = res.data;
    loadedOnce = true;
    if (reset) {
      availableBags = page.bags;
    } else {
      const seen = new Set(availableBags.map((b) => b.id));
      availableBags = [...availableBags, ...page.bags.filter((b) => !seen.has(b.id))];
    }
    hasMoreUnlinked = page.hasMore;
    unlinkedCursor = page.nextCursor;
    if (!query && availableBags.length === 0 && !page.hasMore) {
      hasUnlinked = false;
      attachOpen = false;
    }
  }

  function openAttachPicker() {
    attachOpen = true;
    if (!loadedOnce && !loadingUnlinked) {
      void fetchUnlinkedBags({ reset: true });
    }
    void focusAfterTick(() => filterInput ?? attachSelect);
  }

  function onUnlinkedFilterInput(event: Event) {
    unlinkedQuery = (event.currentTarget as HTMLInputElement).value;
    selectedBagId = "";
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      void fetchUnlinkedBags({ reset: true });
    }, 200);
  }

  function loadMoreUnlinked() {
    if (!hasMoreUnlinked || loadingUnlinked) return;
    void fetchUnlinkedBags({ reset: false });
  }

  async function unlinkBag(bag: OrderView["bags"][number]) {
    if (!currentOrder || bagBusy || busy) return;
    const index = currentOrder.bags.findIndex((b) => b.id === bag.id);
    bagBusy = true;
    bagError = "";
    const res = await actions.bags.update({ id: bag.id, order: { kind: "none" }, item_cents: null });
    if (res.error) {
      bagBusy = false;
      bagError = res.error.message;
      return;
    }
    const refreshed = actions.pricing.getOrder ? await actions.pricing.getOrder({ id: currentOrder.id }) : null;
    bagBusy = false;
    if (refreshed && "data" in refreshed && refreshed.data) {
      currentOrder = refreshed.data;
      hasUnlinked = true;
      if (loadedOnce && !availableBags.some((b) => b.id === bag.id)) {
        const q = unlinkedQuery.trim().toLowerCase();
        const haystack = `${bag.name} ${bag.roaster ?? ""} ${bag.roast_date ?? ""}`.toLowerCase();
        if (!q || haystack.includes(q)) {
          availableBags = [
            { id: bag.id, name: bag.name, roaster: bag.roaster, amount_g: bag.amount_g, roast_date: bag.roast_date },
            ...availableBags,
          ];
        }
      }
      showToast(`Unlinked ${bag.name}.`);
      const next = currentOrder.bags[index] ?? currentOrder.bags[index - 1];
      void restoreFocus(
        () => (next ? bagsEl?.querySelector<HTMLElement>(`[data-unlink="${next.id}"]`) : null),
        () => addBagLink ?? editOrderBtn,
      );
      return;
    }
    reloadWithToast({ message: `Unlinked ${bag.name}.` });
  }

  async function attachBag() {
    const bagId = Number(selectedBagId);
    if (!currentOrder || !Number.isInteger(bagId) || bagId <= 0 || bagBusy || busy) return;
    const picked = availableBags.find((b) => b.id === bagId);
    bagBusy = true;
    bagError = "";
    const res = await actions.bags.update({ id: bagId, order: { kind: "existing", id: currentOrder.id }, item_cents: null });
    if (res.error) {
      bagBusy = false;
      bagError = res.error.message;
      return;
    }
    const refreshed = actions.pricing.getOrder ? await actions.pricing.getOrder({ id: currentOrder.id }) : null;
    bagBusy = false;
    if (refreshed && "data" in refreshed && refreshed.data) {
      currentOrder = refreshed.data;
      availableBags = availableBags.filter((b) => b.id !== bagId);
      selectedBagId = "";
      if (availableBags.length === 0 && !hasMoreUnlinked && !unlinkedQuery.trim()) {
        hasUnlinked = false;
        attachOpen = false;
      }
      showToast(picked ? `Added ${picked.name} to this order.` : "Added bag to this order.");
      void restoreFocus(() => attachSelect, () => addBagLink ?? editOrderBtn);
      return;
    }
    reloadWithToast({ message: picked ? `Added ${picked.name} to this order.` : "Added bag to this order." });
  }
</script>

{#if currentOrder}
  <div class="max-w-3xl">
    <div class="page-head">
      <div>
        <h1 class="page-title">{currentOrder.title}</h1>
        <p class="muted m-0 mt-1 font-ui text-ui">
          {currentOrder.box ? "Subscription box" : "One-off order"}, {formatDate(currentOrder.ordered_on)}
        </p>
      </div>
      {#if !editing}<button bind:this={editOrderBtn} type="button" class="btn btn-quiet btn-small" onclick={startEdit}>Edit order</button>{/if}
    </div>

    <section bind:this={bagsEl} class="mb-6 overflow-hidden rounded-md border border-line bg-surface font-ui">
      <div class="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
        <h2 class="panel-heading">Bags</h2>
        <span class="muted text-label">
          {#if currentOrder.bags.length === 0}No bags{:else}{currentOrder.missing > 0 ? `${currentOrder.bags.length} of ${currentOrder.expected} bags added` : plural(currentOrder.bags.length, "bag")}, split by {currentOrder.split}{/if}
        </span>
      </div>
      {#if currentOrder.bags.length === 0}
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
                {#if currentOrder.split === "item price"}<th scope="col" class="hidden px-2 py-2 text-right font-normal sm:table-cell">Price</th>{/if}
                <th scope="col" class="px-2 py-2 text-right font-normal">Share</th>
                <th scope="col" class="px-2 py-2 text-right font-normal">Per 100g</th>
                <th scope="col" class="px-5 py-2 text-right font-normal"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {#each currentOrder.bags as bag (bag.id)}<tr class="border-t border-line">
                  <td class="px-5 py-2.5">
                    <a href={route(`/bags/${bag.id}`)} class="inline-flex min-h-7 items-center font-medium text-ink pointer-coarse:min-h-11">{bag.name}</a>
                    {#if bag.roaster && bag.name !== bag.roaster}<span class="block text-label text-muted">{bag.roaster}</span>{/if}
                  </td>
                  <td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell">{formatGrams(bag.amount_g)}</td>
                  {#if currentOrder.split === "item price"}<td class="hidden px-2 py-2.5 text-right text-muted sm:table-cell">
                      {formatMoney(bag.item_cents ?? 0)}
                    </td>{/if}
                  <td class="px-2 py-2.5 text-right font-medium">{formatMoney(bag.cost_cents)}</td>
                  <td class="px-2 py-2.5 text-right text-muted">
                    {bag.cost_per_100g_cents === null ? "" : formatMoney(bag.cost_per_100g_cents)}
                  </td>
                  <td class="px-5 py-2.5 text-right">
                    <RowActionButton label="Unlink" context={bag.name} data-unlink={bag.id} disabled={busy || bagBusy} onclick={() => unlinkBag(bag)} />
                  </td>
                </tr>{/each}
              {#if currentOrder.missing > 0}<tr class="border-t border-dashed border-line text-muted">
                  <td class="px-5 py-2.5">
                    {plural(currentOrder.missing, "bag")} not added yet
                    <span class="block text-label">Held back so the bags already added don’t look expensive.</span>
                  </td>
                  <td class="hidden sm:table-cell"></td>
                  {#if currentOrder.split === "item price"}<td class="hidden sm:table-cell"></td>{/if}
                  <td class="px-2 py-2.5 text-right">{formatMoney(currentOrder.missing_cents)}</td>
                  <td class="px-2 py-2.5"></td>
                  <td class="px-5 py-2.5"></td>
                </tr>{/if}
            </tbody>
          </table>
        </div>
      {/if}
      {#if bagError}<p class="note note-error mx-5 mb-3" role="alert">{bagError}</p>{/if}
      {#if currentOrder.missing > 0 || !currentOrder.box}<div class="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
          <a bind:this={addBagLink} href={route(`/add?order=${currentOrder.id}`)} class="inline-flex min-h-7 items-center text-ui pointer-coarse:min-h-11">Add a bag to this order</a>
          {#if hasUnlinked}
            {#if !attachOpen}
              <button type="button" class="btn btn-small btn-quiet" disabled={busy || bagBusy} onclick={openAttachPicker}>Attach existing bag</button>
            {:else}
              <div class="flex max-w-full flex-wrap items-center gap-2">
                <input
                  bind:this={filterInput}
                  type="search"
                  class="field field-small w-40 max-w-full sm:w-48"
                  placeholder="Filter bags…"
                  aria-label="Filter unlinked bags"
                  disabled={busy || bagBusy}
                  value={unlinkedQuery}
                  oninput={onUnlinkedFilterInput}
                />
                <select
                  bind:this={attachSelect}
                  class="field field-small w-auto max-w-full text-muted sm:max-w-[24rem]"
                  aria-label="Attach existing bag"
                  disabled={busy || bagBusy || loadingUnlinked}
                  bind:value={selectedBagId}
                >
                  <option value="">{loadingUnlinked ? "Loading bags…" : availableBags.length === 0 ? "No matching bags" : "Attach existing bag…"}</option>
                  {#each sortedAvailableBags as bag (bag.id)}
                    <option value={String(bag.id)}>
                      {bag.name}{bag.roaster && bag.name !== bag.roaster ? ` — ${bag.roaster}` : ""} ({formatGrams(bag.amount_g)}, {formatDate(bag.roast_date)})
                    </option>
                  {/each}
                </select>
                <button type="button" class="btn btn-small btn-quiet" disabled={busy || bagBusy || loadingUnlinked || !selectedBagId} onclick={attachBag}>Attach</button>
                {#if hasMoreUnlinked}
                  <button type="button" class="btn btn-small btn-quiet" disabled={busy || bagBusy || loadingUnlinked} onclick={loadMoreUnlinked}>
                    {loadingUnlinked ? "Loading…" : "Load more"}
                  </button>
                {/if}
              </div>
            {/if}
          {/if}
        </div>{/if}
    </section>

    {#if editing}
      <form bind:this={editFormEl} class="mb-6 grid gap-3 rounded-md border border-line bg-surface px-5 py-4" onsubmit={save} novalidate>
        <h2 class="panel-heading">Edit order</h2>
        <div class="grid gap-3 *:min-w-0 sm:grid-cols-2">
          {#if !currentOrder.box}<Picker label="Seller" options={sellerOptions} placeholder="Shop or roaster you paid" bind:value={draft.seller} />{/if}
          <label class="stack">
            {currentOrder.box ? "Box month" : "Order date"}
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
              <button type="button" class="btn btn-danger" disabled={busy} onclick={remove}>Delete</button>
              <button bind:this={keepDeleteBtn} type="button" class="btn btn-quiet" onclick={cancelDelete}>Keep</button>
            </span>
          {:else}
            <button bind:this={deleteOrderBtn} type="button" class="btn btn-danger" disabled={busy} onclick={startDelete}>Delete order</button>
          {/if}
        </div>
      </form>
    {:else}
      <section class="mb-6 rounded-md border border-line bg-surface px-5 py-4 font-ui">
        <h2 class="panel-heading mb-3">Charges</h2>
        <dl class="m-0 grid gap-1.5 text-ui">
          {#each currentOrder.lines as line (line.label)}<div class={["flex justify-between gap-4", line.muted && "text-muted"]}>
              <dt>{line.label}</dt>
              <dd class="m-0">{line.cents < 0 ? "−" + formatMoney(-line.cents) : formatMoney(line.cents)}</dd>
            </div>{/each}
          <div class="mt-1 flex justify-between gap-4 border-t border-line pt-2 font-semibold">
            <dt>Total charged</dt>
            <dd class="m-0">{formatMoney(currentOrder.total_cents)}</dd>
          </div>
        </dl>
        {#if currentOrder.note}<p class="muted m-0 mt-3 text-label">{currentOrder.note}</p>{/if}
      </section>
    {/if}
  </div>
{:else}
  <div class="page-head">
    <h1 class="page-title">Order not found</h1>
    <a href={route("/settings/prices")}>Prices</a>
  </div>
{/if}
