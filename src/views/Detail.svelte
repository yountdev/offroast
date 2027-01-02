<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { photoEdge } from "../lib/photo-edge";
  import { NETWORK_ERROR, actions, demo, route } from "../lib/client";
  import { firstFocusable, focusAfterTick, restoreFocus } from "../lib/focus";
  import { showToast } from "../lib/toast";
  import {
    PHOTO_ACCEPT,
    createBagPhotoUploadHandler,
    createImageWatcher,
    createObjectUrlOwner,
  } from "../lib/upload-photo";
  import Icon from "../components/Icon.svelte";
  import LiveStatus from "../components/LiveStatus.svelte";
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
  import { bagImageSrc, caffeineSummary, formatDate, formatGrams, plural } from "../lib/ui";
  import { ROAST_LEVEL_LABEL } from "../shared/rest-window";
  import { formatMoney } from "../shared/cost";
  import type { DetailData } from "./Detail";
  let { data }: { data: DetailData } = $props();
  const { bag, restConfig, today, imgSrc, price, currency, agtron, roastLevel, coffeeName, notes, timeZone } = $derived(data);
  const title = $derived(bag ? bagTitle(bag, coffeeName) : "");
  const showOriginRow = $derived(Boolean(bag?.origin && !usesExplicitName(bag, coffeeName)));
  const since = $derived(bag ? dosesSince(bag) : null);
  const otherFrozenDays = $derived(bag ? bag.days_frozen - (since ? daysBetween(since, today) : 0) : 0);
  const restedDays = $derived(bag ? (bag.state === "empty" ? restAtEmpty(bag, today) : bag.days_rested) : null);
  const cafInfo = $derived(bag ? caffeineSummary(bag) : null);

  const needsRoastLevelHint = $derived(
    Boolean(bag && restConfig?.enabled && bag.state !== "empty" && bag.days_rested !== null && !bag.roast_level),
  );
  const mobile = typeof matchMedia === "function" ? new MediaQuery("(width < 64rem)") : null;
  const dark = typeof matchMedia === "function" ? new MediaQuery("(prefers-color-scheme: dark)") : null;
  const hasCoffee = $derived(
    Boolean(
      bag &&
        ((roastLevel && bag.roast_level) ||
          (agtron && bag.agtron !== null) ||
          (restConfig?.enabled && bag.rest_days !== null) ||
          bag.processing.length ||
          bag.varietals.length ||
          bag.tasting_notes.length ||
          cafInfo),
    ),
  );
  const provenance = $derived(
    bag
      ? [
          showOriginRow && bag.origin && { label: "From", value: bag.origin.name },
          bag.region && { label: "Region", value: bag.region },
          bag.producer && { label: "Producer", value: bag.producer },
          bag.farm && { label: "Farm or station", value: bag.farm },
        ].filter((row): row is { label: string; value: string } => Boolean(row))
      : [],
  );

  const hasPurchase = $derived(Boolean(price || bag?.product_url));
  const hasDetails = $derived(hasCoffee || provenance.length || (hasPurchase && !mobile?.current));
  let viewer: HTMLDialogElement;
  let summaryEl = $state<HTMLElement>();
  let recoveryEl = $state<HTMLDivElement>();
  let enlargePhotoBtn = $state<HTMLButtonElement>();
  let edge = $state<string | null>(null);
  const matchedEdge = $derived(dark?.current ? null : edge);
  let imgStatus = $state<"loading" | "loaded" | "failed">("loading");
  let localImgSrc = $state<string | null | undefined>(undefined);
  let recoveryAction = $state<"retry" | "upload" | "dismiss" | null>(null);
  let recoveryError = $state("");
  let recoveryDismissed = $state(false);
  let retryFailed = $state(false);
  const objectUrl = createObjectUrlOwner();
  const recoveryBusy = $derived(recoveryAction !== null);
  const activeImgSrc = $derived(localImgSrc !== undefined ? localImgSrc : imgSrc);
  const showPhoto = $derived(Boolean(activeImgSrc && imgStatus !== "failed"));
  const showRecovery = $derived(
    Boolean(!recoveryDismissed && bag?.product_url && !showPhoto && (bag.image_scrape_error || imgStatus === "failed")),
  );
  const productHost = $derived.by(() => {
    if (!bag?.product_url) return null;
    try {
      return new URL(bag.product_url).hostname.replace(/^www\./, "");
    } catch {
      return null;
    }
  });

  onDestroy(objectUrl.revoke);

  let lastBagId = untrack(() => bag?.id ?? null);
  let lastPropImgSrc = untrack(() => imgSrc);
  let lastScrapeError = untrack(() => bag?.image_scrape_error ?? null);
  $effect(() => {
    const nextBagId = bag?.id ?? null;
    const nextPropImgSrc = imgSrc;
    const nextScrapeError = bag?.image_scrape_error ?? null;
    if (nextBagId !== lastBagId || nextPropImgSrc !== lastPropImgSrc || nextScrapeError !== lastScrapeError) {
      lastBagId = nextBagId;
      lastPropImgSrc = nextPropImgSrc;
      lastScrapeError = nextScrapeError;
      objectUrl.revoke();
      localImgSrc = undefined;
      imgStatus = "loading";
      edge = null;
      recoveryError = "";
      recoveryDismissed = false;
      retryFailed = false;
    }
  });

  const watchImage = createImageWatcher({
    completeCheck: "sync",
    onStatus(status, img) {
      imgStatus = status;
      edge = photoEdge(img);
    },
  });

  function focusInRecovery(allowBody = false): boolean {
    const active = document.activeElement;
    if (!active) return allowBody;
    if (recoveryEl?.contains(active)) return true;
    return allowBody && active === document.body;
  }

  async function retryFetch() {
    if (!bag || recoveryBusy) return;
    recoveryAction = "retry";
    recoveryError = "";
    let shouldMoveFocus = false;
    try {
      const res = await actions.bags.refreshImage({ id: bag.id });
      if (res.error) {
        retryFailed = true;
        recoveryError = res.error.message;
        return;
      }
      shouldMoveFocus = focusInRecovery();
      objectUrl.revoke();
      localImgSrc = bagImageSrc({ id: bag.id, image_key: res.data.image_key });
      imgStatus = "loading";
      edge = null;
      retryFailed = false;
      showToast("Photo fetched.", { tone: "open" });
    } catch {
      recoveryError = NETWORK_ERROR;
    } finally {
      recoveryAction = null;
    }
    if (shouldMoveFocus) {
      await restoreFocus(
        () => enlargePhotoBtn,
        () => firstFocusable(summaryEl) ?? summaryEl,
      );
    }
  }

  async function dismissRecovery() {
    if (!bag || recoveryBusy) return;
    if (!bag.image_scrape_error && !retryFailed) {
      const shouldMoveFocus = focusInRecovery();
      recoveryDismissed = true;
      recoveryError = "";
      if (shouldMoveFocus) {
        await restoreFocus(
          () => firstFocusable(summaryEl),
          () => summaryEl,
        );
      }
      return;
    }
    recoveryAction = "dismiss";
    recoveryError = "";
    let shouldMoveFocus = false;
    try {
      const res = await actions.bags.dismissImageError({ id: bag.id });
      if (res.error) {
        recoveryError = res.error.message;
        return;
      }
      shouldMoveFocus = focusInRecovery();
      recoveryDismissed = true;
      retryFailed = false;
    } catch {
      recoveryError = NETWORK_ERROR;
    } finally {
      recoveryAction = null;
    }
    if (shouldMoveFocus) {
      await restoreFocus(
        () => firstFocusable(summaryEl),
        () => summaryEl,
      );
    }
  }

  async function uploadPhotoInline(event: Event) {
    if (recoveryBusy) return;
    const input = event.currentTarget as HTMLInputElement;
    if (!input.files?.[0] || !bag) return;
    let shouldMoveFocus = false;
    let uploaded = false;
    const run = createBagPhotoUploadHandler({
      getBagId: () => bag?.id ?? null,
      objectUrl,
      setBusy: (busy) => {
        recoveryAction = busy ? "upload" : null;
      },
      setError: (message) => {
        recoveryError = message;
      },
      onUploaded: ({ previewUrl }) => {
        shouldMoveFocus = focusInRecovery(true);
        uploaded = true;
        localImgSrc = previewUrl;
        imgStatus = "loading";
        edge = null;
      },
    });
    await run(event);
    if (shouldMoveFocus) {
      await restoreFocus(
        () => enlargePhotoBtn,
        () => firstFocusable(summaryEl) ?? summaryEl,
      );
    } else if (!uploaded && (!document.activeElement || document.activeElement === document.body)) {
      await focusAfterTick(input);
    }
  }
</script>

{#if bag}<div class="max-w-3xl lg:max-w-none">
    <BagEditor {bag} {today} {coffeeName}>
      {#snippet children(history)}<div class={["grid grid-cols-1 items-start gap-4 lg:gap-5", hasDetails ? "columns" : "solo"]}>
        <section bind:this={summaryEl} tabindex="-1" class="summary min-w-0 overflow-hidden rounded-md border border-line bg-surface">
          {#if since}
            <DosesBand id={bag.id} name={title} {since} {today} />{/if}
          <div class="stats flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-3 lg:px-5 lg:py-4">
            <div
              class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-ui"
              title={bag.days_frozen > 0 ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen` : undefined}
            >
              {#if !bag.roast_date}<span class="text-card text-muted">
                  No roast date
                </span>
                <a class="text-ui text-muted hover:text-ink" href={route(`/bags/${bag.id}/edit`)}>Add one</a>{:else}{#if restedDays === null}<span class="text-card text-muted">Finished</span>{:else}
                  <strong class="text-hero leading-none font-bold tabular-nums text-ink">{restedDays}</strong>
                  <span class="text-ui text-muted">
                    {(restedDays === 1 ? "day rested" : "days rested") +
                      (bag.state === "empty" ? " when finished" : bag.state === "frozen" || since ? ", paused while frozen" : "")}
                  </span>
                {/if}{/if}
            </div>

            <dl class="m-0 flex flex-wrap gap-x-4 gap-y-2 font-ui text-ui">
              {#if bag.roast_date}<div>
                  <dt class="text-label text-muted">Roasted</dt>
                  <dd class="m-0 font-medium text-ink">{formatDate(bag.roast_date)}</dd>
                </div>{/if}
              <div>
                <dt class="text-label text-muted">Weight</dt>
                <dd class="m-0 font-medium tabular-nums text-ink">{formatGrams(bag.amount_g)}</dd>
              </div>
              {#if bag.days_frozen > 0 && (!since || otherFrozenDays > 0)}<div>
                  <dt class="text-label text-muted">Frozen</dt>
                  <dd class="m-0 font-medium tabular-nums text-ink">
                    {bag.days_frozen}
                    {bag.days_frozen === 1 ? "day" : "days"}
                  </dd>
                </div>{/if}
            </dl>
          </div>

          {#if showPhoto && activeImgSrc}
            <figure class={["m-0 overflow-hidden", imgStatus === "loaded" && "bag-photo-frame border-line bg-sunken", matchedEdge !== null && "matched"]} style:background-color={matchedEdge}>
              <button bind:this={enlargePhotoBtn} type="button" aria-label="Enlarge bag photo" onclick={() => viewer.showModal()}>
                {#key activeImgSrc}
                  <img src={activeImgSrc} alt={title} class="bag-photo" fetchpriority="high" decoding="async" {@attach watchImage} />
                {/key}
              </button>
            </figure>
            <dialog
              bind:this={viewer}
              aria-label={title}
              class="m-auto max-h-[94dvh] max-w-[94vw] gap-2 overflow-visible bg-transparent p-0 backdrop:bg-[rgb(20_18_16/0.72)] open:flex open:flex-col open:items-end"
              onclick={(event) => {
                if (event.target === viewer) viewer.close();
              }}
            >
              <button
                type="button"
                aria-label="Close photo"
                class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink shadow-float transition-colors duration-150 hover:bg-sunken motion-reduce:transition-none"
                onclick={() => viewer.close()}
              >
                <Icon name="x" size={18} />
              </button>
              <img
                src={activeImgSrc}
                alt={title}
                loading="lazy"
                decoding="async"
                class="bag-photo-lightbox h-auto max-h-[calc(94dvh-3.5rem)] w-auto max-w-[94vw] rounded-md"
              />
            </dialog>
          {:else if showRecovery}
            <div
              bind:this={recoveryEl}
              data-photo-recovery
              class="photo-recovery flex flex-wrap items-center justify-between gap-3 border-t border-line bg-sunken/50 px-4 py-3 font-ui lg:px-5 lg:py-3.5"
            >
              <div class="min-w-0 flex-1">
                <p class="m-0 text-label font-medium text-ink">
                  {productHost ? `Couldn’t fetch a photo from ${productHost}.` : "Couldn’t fetch a photo from the product page."}
                </p>
                <LiveStatus
                  id="photo-recovery-error"
                  message={recoveryError}
                  politeness="alert"
                  visibility="visible"
                  class="note note-error m-0 mt-0.5 block text-label empty:hidden"
                />
                {#if !recoveryError}
                  <p class="m-0 mt-0.5 text-label text-muted">
                    {bag.image_scrape_error ||
                      (demo ? "Upload your own photo of the bag." : "Retry fetching from the product page or upload your own.")}
                  </p>
                {/if}
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-2 text-label">
                {#if !demo}
                  <button
                    type="button"
                    class="btn btn-small btn-quiet"
                    aria-disabled={recoveryBusy || undefined}
                    aria-describedby={recoveryError ? "photo-recovery-error" : undefined}
                    onclick={retryFetch}
                  >
                    {recoveryAction === "retry" ? "Fetching…" : "Retry fetch"}
                  </button>
                {/if}
                <label
                  class={`btn btn-small btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${recoveryBusy ? "opacity-60" : ""}`}
                >
                  {recoveryAction === "upload" ? "Uploading…" : "Upload photo"}
                  <input
                    type="file"
                    accept={PHOTO_ACCEPT}
                    class="sr-only"
                    aria-disabled={recoveryBusy || undefined}
                    aria-describedby={recoveryError ? "photo-recovery-error" : undefined}
                    onclick={(event) => {
                      if (recoveryBusy) event.preventDefault();
                    }}
                    onchange={uploadPhotoInline}
                  />
                </label>
                <button
                  type="button"
                  class="row-action"
                  aria-disabled={recoveryBusy || undefined}
                  aria-describedby={recoveryError ? "photo-recovery-error" : undefined}
                  onclick={dismissRecovery}
                >
                  {recoveryAction === "dismiss" ? "Dismissing…" : "Dismiss"}
                </button>
              </div>
            </div>
          {:else}
            <div
              bind:this={recoveryEl}
              data-photo-upload
              class="photo-upload flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line px-4 py-2.5 font-ui lg:px-5 lg:py-3"
            >
              <div class="min-w-0 flex-1">
                <LiveStatus
                  id="photo-upload-error"
                  message={recoveryError}
                  politeness="alert"
                  visibility="visible"
                  class="note note-error m-0 block text-label empty:hidden"
                />
                {#if !recoveryError}
                  <p class="m-0 text-label text-muted">No photo yet.</p>
                {/if}
              </div>
              <label
                class={`btn btn-small btn-quiet shrink-0 cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${recoveryBusy ? "opacity-60" : ""}`}
              >
                {recoveryAction === "upload" ? "Uploading…" : "Add photo"}
                <input
                  type="file"
                  accept={PHOTO_ACCEPT}
                  class="sr-only"
                  aria-disabled={recoveryBusy || undefined}
                  aria-busy={recoveryBusy || undefined}
                  aria-invalid={recoveryError ? "true" : undefined}
                  aria-describedby={recoveryError ? "photo-upload-error" : undefined}
                  onclick={(event) => {
                    if (recoveryBusy) event.preventDefault();
                  }}
                  onchange={uploadPhotoInline}
                />
              </label>
            </div>
          {/if}
          <RestTimeline {bag} showLevel={roastLevel} />
          {#if needsRoastLevelHint}<p class="muted m-0 border-t border-line px-5 py-3 text-label">
              Add a roast level in Edit to show a rest window.
            </p>{/if}
        </section>

        {#snippet productLink()}
          {#if bag.product_url}
            <a href={route(bag.product_url)} target="_blank" rel="noopener noreferrer" class="break-all text-ui font-normal">
                      {new URL(bag.product_url).hostname.replace(/^www\./, "")}
                      <span class="inline-flex align-text-bottom"><Icon name="arrow-up-right" size={15} /></span>
                    </a>
          {/if}
        {/snippet}

        {#snippet purchase()}
          <dl class="facts">
              {#if price}<div>
                  <dt class="text-label text-muted">Order</dt>
                  <dd class="m-0 text-ui text-ink">
                    <a href={route(`/orders/${price.order.id}?from=${encodeURIComponent(`/bags/${bag.id}`)}`)} class="text-ink pointer-coarse:-my-3 pointer-coarse:inline-block pointer-coarse:py-3">{price.order.label}</a>
                    <p class="m-0 text-label text-muted">{price.order.summary}</p>
                  </dd>
                </div>
                <div>
                  <dt class="text-label text-muted">Bag cost</dt>
                  <dd class="m-0 text-ui font-medium text-ink">
                    {formatMoney(price.cost_cents, { currency })}
                    {#if price.per100_cents !== null && bag.amount_g !== 100}<span class="font-normal text-muted">
                        ({formatMoney(price.per100_cents, { currency })} / 100g)
                      </span>{/if}
                  </dd>
                </div>{/if}
              {#if bag.product_url && (mobile?.current || !price)}<div>
                  <dt class="text-label text-muted">Product</dt>
                  <dd class="m-0">{@render productLink()}</dd>
                </div>{/if}
          </dl>
        {/snippet}

        {#if hasDetails}
          <section class="profile min-w-0 rounded-md border border-line bg-surface p-4 lg:px-5">
            {#if hasCoffee}
              <h2 class="panel-heading">Coffee</h2>
              <dl class="facts">
              {#if (roastLevel && bag.roast_level) || (agtron && bag.agtron !== null)}<div>
                  <dt class="text-label text-muted">Roast</dt>
                  <dd class="m-0 text-ui text-ink">
                    {[roastLevel && bag.roast_level && ROAST_LEVEL_LABEL[bag.roast_level], agtron && bag.agtron !== null && `Agtron ${bag.agtron}`]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>{/if}
              {#if bag.processing.length > 0}<div>
                  <dt class="text-label text-muted">Process</dt>
                  <dd class="m-0 text-ui text-ink">{bag.processing.map((tag) => tag.name).join(", ")}</dd>
                </div>{/if}
              {#if bag.varietals.length > 0}<div>
                  <dt class="text-label text-muted">Variety</dt>
                  <dd class="m-0 text-ui text-ink">{bag.varietals.map((tag) => tag.name).join(", ")}</dd>
                </div>{/if}
              {#if bag.tasting_notes.length > 0}<div class="tasting">
                  <dt class="text-label text-muted">Tasting notes</dt>
                  <dd class="m-0">
                    <TagChips tags={bag.tasting_notes} colored />
                  </dd>
                </div>{/if}
              {#if restConfig?.enabled && bag.rest_days !== null}<div>
                  <dt class="text-label text-muted">Rest</dt>
                  <dd class="m-0 text-ui tabular-nums text-ink">{plural(bag.rest_days, "day")}</dd>
                </div>{/if}
              {#if cafInfo}<div>
                  <dt class="text-label text-muted">Caffeine</dt>
                  <dd class="m-0">
                    <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} />
                  </dd>
                </div>{/if}
              </dl>
            {/if}
            {#if provenance.length}
              <h2 class="panel-heading">Origin</h2>
              <dl class="facts">
              {#each provenance as row}<div>
                  <dt class="text-label text-muted">{row.label}</dt>
                  <dd class="m-0 text-ui text-ink">
                    {row.value}
                  </dd>
                </div>{/each}
              </dl>
            {/if}
            {#if hasPurchase && !mobile?.current}
              <h2 class="panel-heading flex flex-wrap items-baseline justify-between gap-2">
                Purchase
                {#if price}{@render productLink()}{/if}
              </h2>
              {@render purchase()}
            {/if}
          </section>
        {/if}

        <div class="notes col-span-full min-w-0">
          <BagNotes {bag} {notes} {timeZone} />
        </div>
        {#if hasPurchase && mobile?.current}
          <details class="rounded-md border border-line bg-surface p-4">
            <summary class="panel-heading cursor-pointer">Purchase</summary>
            {@render purchase()}
          </details>
        {/if}
        <div class="history col-span-full hidden min-w-0 has-[>*]:block">
          {@render history()}
        </div>
      </div>{/snippet}
    </BagEditor>
  </div>{:else}<div class="page-head">
    <h1 class="page-title">Bag not found</h1>
    <a href={route("/all")}>History</a>
  </div>{/if}


<style>
  .facts {
    display: grid;
    gap: 0.5rem;
    margin: 0.75rem 0 0;
    overflow-wrap: anywhere;
  }
  .facts > div {
    display: grid;
    align-items: baseline;
    grid-template-columns: 5.75rem minmax(0, 1fr);
    gap: 0.5rem;
  }
  .tasting :global(.chip) { padding-inline: 0.375rem; }
  @media (width < 24rem) {
    .facts > .tasting { grid-template-columns: 1fr; }
  }
  .profile h2:not(:first-child) {
    margin-top: 0.875rem;
    padding-top: 0.875rem;
    border-top: 1px solid var(--color-line);
  }
  figure button {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    place-items: center;
    width: 100%;
    height: 100%;
    padding: 4px;
    cursor: zoom-in;
    outline-offset: -3px;
  }
  dialog button {
    position: relative;
    outline-offset: -3px;
  }
  dialog button:focus-visible::after {
    content: "";
    position: absolute;
    inset: 3px;
    border: 2px solid var(--color-surface);
    border-radius: calc(var(--radius-md, 0.375rem) - 3px);
    pointer-events: none;
  }
  @media (forced-colors: active) {
    dialog button:focus-visible::after {
      display: none;
    }
  }
  .bag-photo {
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: 100%;
    border-radius: 6px;
  }
  .matched button { padding: 0; }
  .matched .bag-photo { border-radius: 0; }
  @media (width < 64rem) {
    .summary {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
    }
    .summary > :global(:not(.stats, figure)) { grid-column: 1 / -1; }
    .summary:has(figure) .stats { padding-right: 0; }
    figure {
      width: clamp(4rem, 22vw, 5.5rem);
      aspect-ratio: 1;
      margin: 0.75rem;
      border-radius: 6px;
    }
  }
  @media (width >= 40rem) {
    .facts > div { grid-template-columns: 7.5rem minmax(0, 1fr); }
  }
  @media (width >= 64rem) {
    .columns { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
    .columns:has(.history > :global(*)) { grid-template-rows: auto auto 1fr; }
    .columns:has(figure):has(.history > :global(*)) .summary { grid-column: 1; grid-row: 1 / 3; }
    .columns:has(figure):has(.history > :global(*)) .profile { grid-column: 2; grid-row: 1; }
    .columns:has(figure):has(.history > :global(*)) .notes { grid-column: 2; grid-row: 2 / 4; }
    .columns:has(figure):has(.history > :global(*)) .history { grid-column: 1; grid-row: 3; }
    .columns:not(:has(figure)):has(.history > :global(*)) .summary { grid-column: 1; grid-row: 1; }
    .columns:not(:has(figure)):has(.history > :global(*)) .profile { grid-column: 2; grid-row: 1 / 3; }
    .columns:not(:has(figure)):has(.history > :global(*)) .history { grid-column: 1; grid-row: 2 / 4; }
    .columns:not(:has(figure)):has(.history > :global(*)) .notes { grid-column: 2; grid-row: 3; }
    .solo { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); grid-template-rows: auto 1fr; }
    .solo .summary { grid-column: 1; grid-row: 1; }
    .solo .history { grid-column: 1; grid-row: 2; }
    .solo .notes { grid-column: 2; grid-row: 1 / 3; }
    figure { height: 23rem; border-top-width: 1px; }
    figure:not(.matched) button { padding: 1rem; }
  }
</style>
