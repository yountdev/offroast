<script lang="ts">
  import { route } from "../../lib/client";
  import { bagFullTitle, bagSubtitle, bagTitle } from "../../shared/bag-title";
  import type { Bag } from "../../lib/db/bags";
  import { bagImageSrc } from "../../lib/ui";
  import { restDaysTitle, upNextReason } from "../../lib/rest-ui";
  import Icon, { type IconName } from "../Icon.svelte";
  import CaffeineChip from "./CaffeineChip.svelte";
  import StateChip from "./StateChip.svelte";

  interface Props {
    bag: Bag;
    coffeeName?: boolean;
    demoPreview?: boolean;
  }

  let { bag, coffeeName = true, demoPreview = false }: Props = $props();

  const title = $derived(bagTitle(bag, coffeeName));
  const fullTitle = $derived(bagFullTitle(bag, coffeeName));
  const bagHref = $derived(demoPreview ? `/demo#/bags/${bag.id}` : route(`/bags/${bag.id}`));
  const frozen = $derived(bag.state === "frozen");
  const reasonInfo = $derived(upNextReason(bag));
  const waiting = $derived(bag.rest?.stage === "resting");
  const place = $derived(bagSubtitle(bag, coffeeName));
  const restTitle = $derived(restDaysTitle(bag));

  const urgencyClass = $derived(
    reasonInfo?.urgency === "fading"
      ? "font-semibold text-danger"
      : reasonInfo?.urgency === "peak"
        ? "font-semibold text-accent"
        : "",
  );

  const reasonText = $derived.by(() => {
    const text = reasonInfo?.text;
    if (!text) return null;
    const bare = frozen ? text.replace(/^Frozen, /, "") : text;
    return bare.charAt(0).toUpperCase() + bare.slice(1);
  });
  const fallback = $derived(bag.days_rested !== null ? "Most rested unopened bag" : "From your unopened bags");
  const action = $derived(frozen ? "thaw" : "open");
  const actionIcon: IconName = $derived(frozen ? "box-arrow-up" : "scissors");
  const actionLabel = $derived(waiting ? (frozen ? "Thaw anyway" : "Open bag anyway") : frozen ? "Thaw" : "Open bag");
</script>

{#snippet sep()}<span aria-hidden="true" class="inline-block w-[1em] shrink-0 text-center text-muted/70 select-none">/</span>{/snippet}

<section
  aria-labelledby="up-next"
  tabindex="-1"
  data-up-next=""
  data-up-next-name={title}
  class="mb-4 flex flex-col border-y border-line py-2.5 font-ui focus:outline-none md:py-3"
>
  <div class="grid grid-cols-1 items-center max-sm:grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[auto_1px_minmax(0,1fr)_auto] md:gap-y-0.5">
    <div class="flex shrink-0 items-center justify-between gap-3 max-sm:col-span-2 sm:col-span-2 md:col-span-1 md:row-span-2 md:flex-col md:items-start md:justify-center md:gap-0.5">
      <div class="flex items-center gap-2.5 md:gap-1.5">
        <h2 id="up-next" class="m-0 text-label font-semibold whitespace-nowrap text-ink">Up next</h2>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-1.5 md:hidden">
        <StateChip state={bag.state} />
        <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
      </div>
    </div>

    <span aria-hidden="true" class="my-0.5 hidden w-px self-stretch bg-line md:row-span-2 md:block"></span>

    <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 sm:col-span-2 md:col-span-1 md:col-start-3 md:row-start-1">
      <a
        href={bagHref}
        data-bag-image={demoPreview ? undefined : (bagImageSrc(bag) ?? undefined)}
        title={title}
        class="line-clamp-2 min-w-0 text-panel leading-snug font-semibold text-ink no-underline hover:underline pointer-coarse:underline pointer-coarse:decoration-line pointer-coarse:underline-offset-2"
      >{title}</a>
      {#if place}<span class="text-ui text-muted max-sm:hidden">{place}</span>{/if}
      <span class="hidden items-center gap-1.5 self-center md:inline-flex">
        <StateChip state={bag.state} />
        <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
      </span>
    </div>

    <p class="m-0 min-w-0 overflow-hidden text-ui max-sm:text-label leading-snug text-muted sm:col-start-1 md:col-start-3 md:row-start-2">
      <span class="-ml-[1em] flex flex-wrap items-baseline gap-y-0.5">
        {#if place && !demoPreview}<span class="inline-flex min-w-0 items-baseline sm:hidden">{@render sep()}<span title={place}>{place}</span></span>{/if}
        <span class={`inline-flex max-w-full items-baseline${urgencyClass ? ` ${urgencyClass}` : ""}`}>{@render sep()}<span>{reasonText ?? fallback}</span></span>
        {#if bag.days_rested !== null}
          <span class="inline-flex max-w-full shrink-0 items-baseline whitespace-nowrap tabular-nums" title={restTitle}>
            {@render sep()}<span>{bag.days_rested} {bag.days_rested === 1 ? "day" : "days"} rested</span>
          </span>
        {/if}
      </span>
    </p>

    <div class="flex shrink-0 items-center justify-start pt-0.5 max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-2 max-sm:justify-end max-sm:pt-0 sm:col-start-2 sm:row-start-3 sm:justify-end sm:pt-0 md:col-start-4 md:row-start-1 md:row-span-2 md:pl-2">
      {#if demoPreview}
        <a href={bagHref} class="btn btn-small">View in demo</a>
      {:else}
        <button
          type="button"
          class={`btn btn-small${waiting ? " btn-quiet" : ""}`}
          data-bag-action={action}
          data-up-next-action=""
          data-id={bag.id}
          data-prev-state={bag.state}
          data-bag-name={fullTitle}
        >
          <span class="grid place-items-center">
            <span data-action-label class="col-start-1 row-start-1 inline-flex items-center gap-1.5 whitespace-nowrap">
              <Icon name={actionIcon} size={15} />
              <span>{actionLabel}<span class="sr-only">{" "}({fullTitle})</span></span>
            </span>
            <span data-action-busy aria-hidden="true" class="invisible col-start-1 row-start-1 whitespace-nowrap">Saving…</span>
          </span>
        </button>
      {/if}
    </div>
  </div>

  <p data-up-next-error role="alert" aria-live="assertive" aria-atomic="true" class="m-0 text-label text-danger [&:not(:empty)]:mt-2"></p>
</section>
