<script lang="ts">
  import { route } from "../../lib/client";
  import { plural } from "../../lib/ui";
  import { DEFAULT_CURRENCY, formatMoney, formatWholeMoney } from "../../shared/cost";
  import type { SpendView } from "../../lib/db/pricing";
  import Icon from "../Icon.svelte";
  let { spend, years = [], currency = DEFAULT_CURRENCY }: { spend: SpendView; years?: string[]; currency?: string } = $props();
  const selectYears = $derived(
    years.includes(spend.year) ? years : [...years, spend.year].sort((a, b) => b.localeCompare(a)),
  );
  const activeMonths = $derived(spend.months.filter((m) => m.cents > 0).length);
  const maxMonth = $derived(Math.max(1, ...spend.months.map((m) => m.cents)));
  const peakMonthKey = $derived(spend.months.find((m) => m.cents > 0 && m.cents === maxMonth)?.key ?? null);
  const maxSeller = $derived(Math.max(1, ...spend.sellers.map((s) => s.cents)));
  const maxRoaster = $derived(Math.max(1, ...spend.roasters.map((r) => r.per100)));
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const row = "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] py-[0.3rem] text-ui";
  const linkRow =
    "group grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-[3px] rounded-md px-1.5 py-[0.3rem] text-ui text-ink no-underline transition-colors duration-100 motion-reduce:transition-none hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11 pointer-coarse:content-center";
  const bar = "col-span-2 h-1.5 min-w-[4px] rounded-r-[3px] bg-accent";
  const whole = (cents: number) => formatWholeMoney(cents, currency);
  const money = (cents: number) => formatMoney(cents, { currency });
</script>

<section class="mb-8 rounded-md border border-line bg-surface px-5 py-4 font-ui" aria-labelledby="spend-title">
  <div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h2 id="spend-title" class="panel-heading">Spending in {spend.year}</h2>
      {#if spend.orders > 0}<span class="muted text-label">
          Based on {plural(spend.pricedBags, "priced bag")}
        </span>{/if}
    </div>
    {#if years.length > 1}{#if years.length <= 4}<nav
        aria-label="Spending year"
        data-spend-years
        class="-my-1 inline-flex shrink-0 rounded-md border border-line p-0.5"
      >
        {#each years as y}<a
            href={route(`/stats?year=${y}#spending`)}
            aria-current={y === spend.year ? "page" : undefined}
            class="inline-flex h-7 items-center justify-center rounded px-2.5 text-label text-muted no-underline tabular-nums transition-colors duration-100 motion-reduce:transition-none hover:text-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-11 pointer-coarse:px-3"
          >
            {y}
          </a>{/each}
      </nav>{:else}<form action={route("/stats")} method="get" data-spend-year-form data-shortcut-safe class="shrink-0">
        <select
          name="year"
          aria-label="Spending year"
          data-spend-year
          value={spend.year}
          class="field field-small w-auto tabular-nums"
        >
          {#each selectYears as y}<option value={y} selected={y === spend.year}>{y}</option>{/each}
        </select>
      </form>{/if}{/if}
  </div>

  {#if spend.orders === 0}
    <p class="muted m-0 text-ui text-pretty">
      No orders in {spend.year} yet. Create a one-off order or set up a subscription in
      <a href={route("/settings/prices")}>Settings</a>, or choose an order when you add a bag.
    </p>
  {:else}

  <dl class="m-0 mb-5 grid grid-cols-2 gap-x-6 gap-y-4">
    <div>
      <dt class="text-label text-muted">Spent</dt>
      <dd class="m-0 mt-1 text-stat leading-tight font-bold">{whole(spend.total)}</dd>
      <dd class="m-0 mt-0.5 text-label text-muted">{plural(spend.orders, "order")}</dd>
    </div>
    <div>
      <dt class="text-label text-muted">Average per 100g</dt>
      <dd class="m-0 mt-1 text-stat leading-tight font-bold">{money(spend.per100)}</dd>
      {#if spend.best}<dd class="m-0 mt-0.5 text-label text-muted">
          Best value: <a href={route(`/bags/${spend.best.id}`)} class="text-muted">{spend.best.name}</a>, {money(spend.best.cost_per_100g_cents ?? 0)}
        </dd>{/if}
    </div>
  </dl>

  {#if activeMonths >= 3}
  <div data-chart class="mb-6">
    <div class="mb-2 flex items-baseline justify-between gap-3">
      <h3 class="m-0 text-ui font-semibold">Per month</h3>
      <p
        data-tip-out
        class="m-0 min-h-[1.25rem] text-right text-label text-muted"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      ></p>
    </div>
    <ol data-rows class="m-0 flex h-36 list-none items-end gap-1.5 p-0" aria-label="Spend per month">
      {#each spend.months as m}<!-- svelte-ignore a11y_no_noninteractive_tabindex (Focus and taps reveal the month total.) --><li
          data-row
          tabindex="0"
          data-tip={`${m.label}: ${money(m.cents)}`}
          class="group flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end gap-1 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span class={`text-micro text-muted whitespace-nowrap${m.key === peakMonthKey ? "" : " max-sm:hidden"}`}>
            {m.cents ? whole(m.cents) : ""}
          </span>
          <span
            class="w-full max-w-10 rounded-t-[3px] transition-shadow duration-100 motion-reduce:transition-none group-data-on:ring-1 group-data-on:ring-ink"
            style={`height: ${(m.cents / maxMonth) * 75}%; min-height: ${m.cents ? 3 : 1}px; background: ${m.cents ? "var(--color-accent)" : "var(--color-line)"}`}
          ></span>
          <span class="text-micro text-muted group-data-on:font-semibold group-data-on:text-ink">
            <span class="sr-only">{m.label}: {money(m.cents)}</span><span aria-hidden="true"><span class="sm:hidden">{m.label.slice(0, 1)}</span><span class="max-sm:hidden">{m.label}</span></span>
          </span>
        </li>{/each}
    </ol>
  </div>
  {/if}

  <div class="mb-4 grid gap-x-8 gap-y-6 sm:grid-cols-2">
    <div>
      <h3 class="mt-0 mb-2 text-ui font-semibold">By seller</h3>
      <div class="-mx-1.5 grid gap-[0.15rem]">
        {#each spend.sellers.slice(0, 8) as s}{#if s.name !== "No seller"}<a
            href={route(`/settings/prices?seller=${encodeURIComponent(s.name)}`)}
            class={linkRow}
          >
            <span class="wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-focus-visible:underline">{s.name}</span>
            <span class="inline-flex items-center gap-1 text-label text-muted">
              <span>{whole(s.cents)}</span>
              <span
                aria-hidden="true"
                class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
                ><Icon name="caret-right" size={12} /></span
              >
            </span>
            <span class={bar} style={`width: ${(s.cents / maxSeller) * 100}%`}></span>
          </a>{:else}<div class={`${row} px-1.5`}>
            <span class="wrap-break-word">{s.name}</span>
            <span class="text-label text-muted">{whole(s.cents)}</span>
            <span class={bar} style={`width: ${(s.cents / maxSeller) * 100}%`}></span>
          </div>{/if}{/each}
      </div>
    </div>
    {#if spend.roasters.length > 0}<div>
      <h3 class="mt-0 mb-2 text-ui font-semibold">Cost per 100g by roaster</h3>
      <div class="-mx-1.5 grid gap-[0.15rem]">
        {#each spend.roasters.slice(0, 8) as r}{#if r.roaster_id !== null}<a
            href={route(`/all?roaster=${r.roaster_id}`)}
            class={linkRow}
            title={plural(r.bags, "bag")}
          >
            <span class="wrap-break-word decoration-line decoration-1 underline-offset-[0.2em] group-hover:underline group-focus-visible:underline">{r.name}</span>
            <span class="inline-flex items-center gap-1 text-label text-muted">
              <span>{money(r.per100)}</span>
              <span
                aria-hidden="true"
                class="inline-flex opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
                ><Icon name="caret-right" size={12} /></span
              >
            </span>
            <span class={bar} style={`width: ${(r.per100 / maxRoaster) * 100}%`}></span>
          </a>{:else}<div class={`${row} px-1.5`} title={plural(r.bags, "bag")}>
            <span class="wrap-break-word">{r.name}</span>
            <span class="text-label text-muted">{money(r.per100)}</span>
            <span class={bar} style={`width: ${(r.per100 / maxRoaster) * 100}%`}></span>
          </div>{/if}{/each}
      </div>
    </div>{/if}
  </div>

  {#if spend.box.orders > 0 && spend.oneOff.orders > 0}<details>
      <summary class="cursor-pointer py-1.5 text-ui text-muted hover:text-ink pointer-coarse:py-3">
        Compare subscriptions and one-off orders
      </summary>
      <table class="mt-2 w-full border-collapse text-ui">
        <thead>
          <tr class="text-left text-label text-muted">
            <th scope="col" class="py-1.5 font-normal"><span class="sr-only">Kind</span></th>
            <th scope="col" class="px-2 py-1.5 text-right font-normal">Bags</th>
            <th scope="col" class="px-2 py-1.5 text-right font-normal">Per 100g</th>
            <th scope="col" class="py-1.5 text-right font-normal">Shipping and tax</th>
          </tr>
        </thead>
        <tbody>
          {#each [["Subscription boxes", spend.box], ["One-off orders", spend.oneOff]] as const as [label, k]}<tr class="border-t border-line">
              <th scope="row" class="py-2 text-left font-medium">{label}</th>
              <td class="px-2 py-2 text-right">{k.bags}</td>
              <td class="px-2 py-2 text-right">{money(k.per100)}</td>
              <td class="py-2 text-right">{pct(k.extrasShare)}</td>
            </tr>{/each}
        </tbody>
      </table>
    </details>{/if}
  {/if}
</section>
