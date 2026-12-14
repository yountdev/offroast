<script lang="ts">
  import { route } from "../lib/client";
  import Icon from "../components/Icon.svelte";
  import { daysBetween } from "../shared/dates";
  import { dosesSince, restAtEmpty } from "../shared/rest";
  import DosesBand from "../components/bags/DosesBand.svelte";
  import BagEditor from "../components/bags/BagEditor.svelte";
  import CaffeineChip from "../components/bags/CaffeineChip.svelte";
  import TagChips from "../components/bags/TagChips.svelte";
  import RestTimeline from "../components/bags/RestTimeline.svelte";
  import { type Bag } from "../lib/db/bags";
  import { caffeineSummary, formatDate, formatGrams, plural } from "../lib/ui";
  import { ROAST_LEVEL_LABEL } from "../shared/rest-window";
  import { formatMoney } from "../shared/cost";
  import type { loadDetail } from "./Detail";
  export let data: Awaited<ReturnType<typeof loadDetail>>;
  const { bag, lists, restConfig, today, imgSrc, price, pricing, agtron } = data;
  const since = bag ? dosesSince(bag) : null;
  const otherFrozenDays = bag ? bag.days_frozen - (since ? daysBetween(since, today) : 0) : 0;
  const restedDays = bag ? (bag.state === "empty" ? restAtEmpty(bag, today) : bag.days_rested) : null;
  const cafInfo = bag ? caffeineSummary(bag) : null;

  const needsRoastLevelHint = Boolean(
    bag && restConfig?.enabled && bag.state !== "empty" && bag.days_rested !== null && !bag.roast_level,
  );
  const hasProfile = Boolean(
    bag &&
    (price ||
      bag.region ||
      bag.producer ||
      bag.farm ||
      bag.roast_level ||
      (agtron && bag.agtron !== null) ||
      bag.rest_days !== null ||
      bag.processing.length ||
      bag.varietals.length ||
      bag.tasting_notes.length ||
      cafInfo ||
      bag.product_url),
  );
  const filterHref = (key: string, value: string) => `/all?${new URLSearchParams({ [key]: value })}`;
  const provenance = bag
    ? [
        bag.region && { label: "Region", value: bag.region, href: filterHref("region", bag.region) },
        bag.producer && { label: "Producer", value: bag.producer, href: filterHref("producer", bag.producer) },
        bag.farm && { label: "Farm or station", value: bag.farm, href: null },
      ].filter((row): row is { label: string; value: string; href: string | null } => Boolean(row))
    : [];

  let imgStatus: "loading" | "loaded" | "failed" = "loading";
  function watchImage(img: HTMLImageElement) {
    const sync = () => {
      if (img.complete) imgStatus = img.naturalWidth > 0 ? "loaded" : "failed";
    };
    img.addEventListener("load", sync);
    img.addEventListener("error", sync);
    sync();
    return {
      destroy() {
        img.removeEventListener("load", sync);
        img.removeEventListener("error", sync);
      },
    };
  }
</script>

{#if bag && lists}<div class="max-w-3xl lg:max-w-none">
    <BagEditor {bag} {lists} {today} {pricing} {agtron}>
      {#snippet children(history)}<div class="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <div class="grid min-w-0 gap-5">
        {#if imgSrc && imgStatus !== "failed"}<figure
            class={`m-0 max-w-[16rem] overflow-hidden rounded-md lg:max-w-none ${imgStatus === "loaded" ? "border border-line bg-sunken" : ""}`}
          >
            {#if bag.product_url}<a
                class="block no-underline"
                href={route(bag.product_url)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open product page for ${bag.name}`}
              >
                <img src={imgSrc} alt={bag.name} class="block h-auto max-h-[24rem] w-full object-contain" use:watchImage />
              </a>{:else}
              <img src={imgSrc} alt={bag.name} class="block h-auto max-h-[24rem] w-full object-contain" use:watchImage />{/if}
          </figure>{/if}

        <section class="overflow-hidden rounded-md border border-line bg-surface lg:order-first">
          {#if since}
            <DosesBand id={bag.id} name={bag.name} {since} {today} />{/if}
          <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-5 py-4">
            <div
              class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-ui"
              title={bag.days_frozen > 0 ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen` : undefined}
            >
              {#if !bag.roast_date}<span class="text-[1.15rem] font-medium text-muted">
                  No roast date
                </span>{:else}{#if restedDays === null}<span class="text-[1.15rem] font-medium text-muted">Finished</span>{:else}
                  <strong class="text-[2rem] leading-none font-bold tabular-nums text-ink">{restedDays}</strong>
                  <span class="text-[0.9rem] text-muted">
                    {(restedDays === 1 ? "day rested" : "days rested") +
                      (bag.state === "empty" ? " when finished" : bag.state === "frozen" || since ? ", paused while frozen" : "")}
                  </span>
                {/if}{/if}
            </div>

            <dl class="m-0 flex flex-wrap gap-x-6 gap-y-2 font-ui text-[0.9rem]">
              <div>
                <dt class="text-[0.82rem] text-muted">Roasted</dt>
                <dd class="m-0 font-medium text-ink">{formatDate(bag.roast_date)}</dd>
              </div>
              <div>
                <dt class="text-[0.82rem] text-muted">Weight</dt>
                <dd class="m-0 font-medium tabular-nums text-ink">{formatGrams(bag.amount_g)}</dd>
              </div>
              {#if price}<div>
                  <dt class="text-[0.82rem] text-muted">Cost</dt>
                  <dd class="m-0 font-medium text-ink">
                    {formatMoney(price.cost_cents)}
                    {#if price.per100_cents !== null}<span class="font-normal text-muted">
                        ({formatMoney(price.per100_cents)} / 100&nbsp;g)
                      </span>{/if}
                  </dd>
                </div>{/if}
              {#if bag.days_frozen > 0 && (!since || otherFrozenDays > 0)}<div>
                  <dt class="text-[0.82rem] text-muted">Frozen</dt>
                  <dd class="m-0 font-medium tabular-nums text-ink">
                    {bag.days_frozen}
                    {bag.days_frozen === 1 ? "day" : "days"}
                  </dd>
                </div>{/if}
            </dl>
          </div>

          <RestTimeline {bag} />
          {#if needsRoastLevelHint}<p class="muted m-0 border-t border-line px-5 py-3 text-[0.82rem]">
              Add a roast level in Edit to show a rest window.
            </p>{/if}
        </section>
        </div>

        <div class="grid min-w-0 gap-5">
          {#if hasProfile}<dl class="m-0 grid gap-3.5 rounded-md border border-line bg-surface px-5 py-4 font-ui">
              {#if price}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Order</dt>
                  <dd class="m-0 text-[0.9rem] text-ink">
                    <a href={route(`/orders/${price.order.id}`)} class="text-ink pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{price.order.label}</a><span class="text-muted"
                      >: {price.order.summary}</span
                    >
                  </dd>
                </div>{/if}
              {#each provenance as row}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">{row.label}</dt>
                  <dd class="m-0 text-[0.9rem] text-ink">
                    {#if row.href}<a href={route(row.href)} class="text-ink">{row.value}</a>{:else}{row.value}{/if}
                  </dd>
                </div>{/each}
              {#if bag.processing.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Process</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.processing} filterKey="processing" />
                  </dd>
                </div>{/if}
              {#if bag.varietals.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Variety</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.varietals} filterKey="varietal" />
                  </dd>
                </div>{/if}
              {#if bag.tasting_notes.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Tasting notes</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.tasting_notes} colored filterKey="note" />
                  </dd>
                </div>{/if}
              {#if bag.roast_level || (agtron && bag.agtron !== null)}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Roast</dt>
                  <dd class="m-0 text-[0.9rem] text-ink">
                    {[bag.roast_level && ROAST_LEVEL_LABEL[bag.roast_level], agtron && bag.agtron !== null && `Agtron ${bag.agtron}`]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>{/if}
              {#if bag.rest_days !== null}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Rest</dt>
                  <dd class="m-0 text-[0.9rem] tabular-nums text-ink">{plural(bag.rest_days, "day")}</dd>
                </div>{/if}
              {#if cafInfo}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Caffeine</dt>
                  <dd class="m-0">
                    <CaffeineChip
                      caffeine={bag.caffeine}
                      decafMethod={bag.decaf_method}
                      lowCafReason={bag.low_caf_reason}
                      href={route(`/all?caffeine=${bag.caffeine}`)}
                    />
                  </dd>
                </div>{/if}
              {#if bag.product_url}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-[0.85rem] text-muted">Product</dt>
                  <dd class="m-0 text-[0.9rem]">
                    <a href={route(bag.product_url)} target="_blank" rel="noopener noreferrer" class="break-all">
                      {new URL(bag.product_url).hostname.replace(/^www\./, "")}
                      <span class="inline-flex align-text-bottom"><Icon name="arrow-up-right" size={15} /></span>
                    </a>
                  </dd>
                </div>{/if}
            </dl>{/if}
          {@render history()}
        </div>
      </div>{/snippet}
    </BagEditor>
  </div>{:else}<div class="page-head">
    <h1 class="page-title">Bag not found</h1>
    <a href={route("/all")}>History</a>
  </div>{/if}
