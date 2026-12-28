<script lang="ts">
  import { route } from "../lib/client";
  import Icon from "../components/Icon.svelte";
  import { daysBetween } from "../shared/dates";
  import { bagTitle, usesExplicitName } from "../shared/bag-title";
  import { dosesSince, restAtEmpty } from "../shared/rest";
  import DosesBand from "../components/bags/DosesBand.svelte";
  import BagEditor from "../components/bags/BagEditor.svelte";
  import CaffeineChip from "../components/bags/CaffeineChip.svelte";
  import BagNotes from "../components/bags/BagNotes.svelte";
  import TagChips from "../components/bags/TagChips.svelte";
  import RestTimeline from "../components/bags/RestTimeline.svelte";
  import { type Bag } from "../lib/db/bags";
  import { caffeineSummary, formatDate, formatGrams, plural } from "../lib/ui";
  import { ROAST_LEVEL_LABEL } from "../shared/rest-window";
  import { formatMoney } from "../shared/cost";
  import type { Attachment } from "svelte/attachments";
  import type { DetailData } from "./Detail";
  let { data }: { data: DetailData } = $props();
  const { bag, restConfig, today, imgSrc, price, agtron, roastLevel, coffeeName, notes, timeZone } = $derived(data);
  const title = $derived(bag ? bagTitle(bag, coffeeName) : "");
  const showOriginRow = $derived(Boolean(bag?.origin && !usesExplicitName(bag, coffeeName)));
  const since = $derived(bag ? dosesSince(bag) : null);
  const otherFrozenDays = $derived(bag ? bag.days_frozen - (since ? daysBetween(since, today) : 0) : 0);
  const restedDays = $derived(bag ? (bag.state === "empty" ? restAtEmpty(bag, today) : bag.days_rested) : null);
  const cafInfo = $derived(bag ? caffeineSummary(bag) : null);

  const needsRoastLevelHint = $derived(
    Boolean(bag && restConfig?.enabled && bag.state !== "empty" && bag.days_rested !== null && !bag.roast_level),
  );
  const hasProfile = $derived(
    Boolean(
      bag &&
        (price ||
          showOriginRow ||
          bag.region ||
          bag.producer ||
          bag.farm ||
          (roastLevel && bag.roast_level) ||
          (agtron && bag.agtron !== null) ||
          (restConfig?.enabled && bag.rest_days !== null) ||
          bag.processing.length ||
          bag.varietals.length ||
          bag.tasting_notes.length ||
          cafInfo ||
          bag.product_url),
    ),
  );
  const provenance = $derived(
    bag
      ? [
          showOriginRow && bag.origin && { label: "Origin", value: bag.origin.name },
          bag.region && { label: "Region", value: bag.region },
          bag.producer && { label: "Producer", value: bag.producer },
          bag.farm && { label: "Farm or station", value: bag.farm },
        ].filter((row): row is { label: string; value: string } => Boolean(row))
      : [],
  );

  let imgStatus = $state<"loading" | "loaded" | "failed">("loading");
  const watchImage: Attachment<HTMLImageElement> = (img) => {
    const sync = () => {
      if (img.complete) imgStatus = img.naturalWidth > 0 ? "loaded" : "failed";
    };
    img.addEventListener("load", sync);
    img.addEventListener("error", sync);
    sync();
    return () => {
      img.removeEventListener("load", sync);
      img.removeEventListener("error", sync);
    };
  };
</script>

{#if bag}<div class="max-w-3xl lg:max-w-none">
    <BagEditor {bag} {today} {coffeeName}>
      {#snippet children(history)}<div class="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <div class="max-lg:contents lg:grid lg:min-w-0 lg:gap-5">
        <section class="max-lg:order-1 min-w-0 overflow-hidden rounded-md border border-line bg-surface">
          {#if since}
            <DosesBand id={bag.id} name={title} {since} {today} />{/if}
          <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-5 py-4">
            <div
              class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-ui"
              title={bag.days_frozen > 0 ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen` : undefined}
            >
              {#if !bag.roast_date}<span class="text-card text-muted">
                  No roast date
                </span>{:else}{#if restedDays === null}<span class="text-card text-muted">Finished</span>{:else}
                  <strong class="text-hero leading-none font-bold tabular-nums text-ink">{restedDays}</strong>
                  <span class="text-ui text-muted">
                    {(restedDays === 1 ? "day rested" : "days rested") +
                      (bag.state === "empty" ? " when finished" : bag.state === "frozen" || since ? ", paused while frozen" : "")}
                  </span>
                {/if}{/if}
            </div>

            <dl class="m-0 flex flex-wrap gap-x-6 gap-y-2 font-ui text-ui">
              <div>
                <dt class="text-label text-muted">Roasted</dt>
                <dd class="m-0 font-medium text-ink">{formatDate(bag.roast_date)}</dd>
              </div>
              <div>
                <dt class="text-label text-muted">Weight</dt>
                <dd class="m-0 font-medium tabular-nums text-ink">{formatGrams(bag.amount_g)}</dd>
              </div>
              {#if price}<div>
                  <dt class="text-label text-muted">Cost</dt>
                  <dd class="m-0 font-medium text-ink">
                    {formatMoney(price.cost_cents)}
                    {#if price.per100_cents !== null && bag.amount_g !== 100}<span class="font-normal text-muted">
                        ({formatMoney(price.per100_cents)} / 100g)
                      </span>{/if}
                  </dd>
                </div>{/if}
              {#if bag.days_frozen > 0 && (!since || otherFrozenDays > 0)}<div>
                  <dt class="text-label text-muted">Frozen</dt>
                  <dd class="m-0 font-medium tabular-nums text-ink">
                    {bag.days_frozen}
                    {bag.days_frozen === 1 ? "day" : "days"}
                  </dd>
                </div>{/if}
            </dl>
          </div>

          <RestTimeline {bag} showLevel={roastLevel} />
          {#if needsRoastLevelHint}<p class="muted m-0 border-t border-line px-5 py-3 text-label">
              Add a roast level in Edit to show a rest window.
            </p>{/if}
        </section>

        {#if imgSrc && imgStatus !== "failed"}<figure
            class={`max-lg:order-4 m-0 w-fit max-w-full overflow-hidden rounded-md ${imgStatus === "loaded" ? "bag-photo-frame border border-line bg-sunken" : ""}`}
          >
            <img src={imgSrc} alt={title} class="bag-photo block h-auto max-h-[32rem] w-auto max-w-full" {@attach watchImage} />
          </figure>{/if}
        </div>

        <div class="max-lg:contents lg:grid lg:min-w-0 lg:gap-5">
          {#if hasProfile}<section class="max-lg:order-2 min-w-0 rounded-md border border-line bg-surface px-5 py-4">
            <h2 class="panel-heading mb-3">Details</h2>
            <dl class="m-0 grid gap-3.5 font-ui">
              {#if price}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Order</dt>
                  <dd class="m-0 text-ui text-ink">
                    <a href={route(`/orders/${price.order.id}?from=${encodeURIComponent(`/bags/${bag.id}`)}`)} class="text-ink pointer-coarse:-my-3 pointer-coarse:inline-block pointer-coarse:py-3">{price.order.label}</a>
                    <p class="m-0 text-label text-muted">{price.order.summary}</p>
                  </dd>
                </div>{/if}
              {#each provenance as row}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">{row.label}</dt>
                  <dd class="m-0 text-ui text-ink">
                    {row.value}
                  </dd>
                </div>{/each}
              {#if bag.processing.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Process</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.processing} />
                  </dd>
                </div>{/if}
              {#if bag.varietals.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Variety</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.varietals} />
                  </dd>
                </div>{/if}
              {#if bag.tasting_notes.length > 0}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Tasting notes</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.tasting_notes} colored />
                  </dd>
                </div>{/if}
              {#if (roastLevel && bag.roast_level) || (agtron && bag.agtron !== null)}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Roast</dt>
                  <dd class="m-0 text-ui text-ink">
                    {[roastLevel && bag.roast_level && ROAST_LEVEL_LABEL[bag.roast_level], agtron && bag.agtron !== null && `Agtron ${bag.agtron}`]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>{/if}
              {#if restConfig?.enabled && bag.rest_days !== null}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Rest</dt>
                  <dd class="m-0 text-ui tabular-nums text-ink">{plural(bag.rest_days, "day")}</dd>
                </div>{/if}
              {#if cafInfo}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Caffeine</dt>
                  <dd class="m-0">
                    <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} />
                  </dd>
                </div>{/if}
              {#if bag.product_url}<div class="grid gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
                  <dt class="text-label text-muted">Product</dt>
                  <dd class="m-0 text-ui">
                    <a href={route(bag.product_url)} target="_blank" rel="noopener noreferrer" class="break-all">
                      {new URL(bag.product_url).hostname.replace(/^www\./, "")}
                      <span class="inline-flex align-text-bottom"><Icon name="arrow-up-right" size={15} /></span>
                    </a>
                  </dd>
                </div>{/if}
            </dl>
          </section>{/if}
          <div class="max-lg:order-3 min-w-0">
            <BagNotes {bag} {notes} {timeZone} />
          </div>
          <div class="hidden has-[>*]:block max-lg:order-5 min-w-0">
            {@render history()}
          </div>
        </div>
      </div>{/snippet}
    </BagEditor>
  </div>{:else}<div class="page-head">
    <h1 class="page-title">Bag not found</h1>
    <a href={route("/all")}>History</a>
  </div>{/if}
