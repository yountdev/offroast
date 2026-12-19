<script lang="ts">
  import { route } from "../../lib/client";
  import type { Bag } from "../../lib/db/bags";
  import { restDaysTitle, upNextReason } from "../../lib/rest-ui";
  import Icon, { type IconName } from "../Icon.svelte";
  import CaffeineChip from "./CaffeineChip.svelte";
  import StateChip from "./StateChip.svelte";

  interface Props {
    bag: Bag;
    slot?: "rest" | "fallback";
    readyCount?: number;
  }

  let { bag, slot, readyCount = 0 }: Props = $props();

  const useRest = $derived(slot !== "fallback");
  const headingId = $derived(slot === "fallback" ? "up-next-fallback" : "up-next");
  const whyId = $derived(slot === "fallback" ? "up-next-why-fallback" : "up-next-why");

  const frozen = $derived(bag.state === "frozen");
  const reasonInfo = $derived(useRest ? upNextReason(bag) : null);
  const waiting = $derived(useRest && bag.rest?.stage === "resting");
  const place = $derived([bag.roaster?.name, bag.origin?.name].filter(Boolean).join(" / "));
  const restTitle = $derived(restDaysTitle(bag));

  const urgencyClass = $derived(
    reasonInfo?.urgency === "fading"
      ? "font-semibold text-danger"
      : reasonInfo?.urgency === "peak"
        ? "font-semibold text-accent"
        : "",
  );

  const fallback = $derived(bag.days_rested !== null ? "Most rested unopened bag" : "From your unopened bags");
  const action = $derived(frozen ? "thaw-seal" : "open");
  const actionIcon: IconName = $derived(frozen ? "box-arrow-up" : "scissors");
  const actionLabel = $derived(frozen ? "Thaw" : "Open bag");
  const waitingLabel = $derived(frozen ? "Thaw anyway" : "Open bag anyway");
</script>

{#snippet sep()}<span aria-hidden="true" class="inline-block w-[1em] shrink-0 text-center text-muted/70 select-none">/</span>{/snippet}

{#snippet actionButton(label: string, quiet: boolean, mode?: "rest" | "fallback")}
  <button
    type="button"
    data-rest-slot={mode === "rest" ? "" : undefined}
    data-rest-fallback={mode === "fallback" ? "" : undefined}
    class={`btn btn-small${quiet ? " btn-quiet" : ""}`}
    data-bag-action={action}
    data-up-next-action=""
    data-id={bag.id}
    data-prev-state={bag.state}
    data-bag-name={bag.name}
    aria-keyshortcuts="o"
  >
    <span class="grid place-items-center">
      <span data-action-label class="col-start-1 row-start-1 inline-flex items-center gap-1.5 whitespace-nowrap">
        <Icon name={actionIcon} size={15} />
        <span>{label}<span class="sr-only">{" "}({bag.name})</span></span>
      </span>
      <span data-action-busy aria-hidden="true" class="invisible col-start-1 row-start-1 whitespace-nowrap">Saving…</span>
    </span>
  </button>
{/snippet}

<section
  aria-labelledby={headingId}
  tabindex="-1"
  data-up-next=""
  data-up-next-name={bag.name}
  data-rest-slot={slot === "rest" ? "" : undefined}
  data-rest-fallback={slot === "fallback" ? "" : undefined}
  data-rest-content={reasonInfo ? "" : undefined}
  class="mb-4 flex flex-col gap-2 border-y border-line py-2.5 font-ui focus:outline-none md:py-3"
>
  <div class="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[auto_1px_minmax(0,1fr)_auto] md:gap-y-0.5">
    <div class="flex shrink-0 items-center justify-between gap-3 sm:col-span-2 md:col-span-1 md:row-span-2 md:flex-col md:items-start md:justify-center md:gap-0.5">
      <div class="flex items-baseline gap-2.5 md:flex-col md:items-start md:gap-0.5">
        <h2 id={headingId} class="m-0 text-[0.85rem] font-semibold whitespace-nowrap text-ink">Up next</h2>
        <button
          type="button"
          popovertarget={whyId}
          aria-expanded="false"
          class="inline-flex cursor-pointer items-center rounded text-[0.75rem] whitespace-nowrap text-muted underline decoration-line underline-offset-2 transition-colors hover:text-ink hover:decoration-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:-mx-1.5 pointer-coarse:-my-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center pointer-coarse:px-2"
        >Why?<span class="sr-only">{" "}(how Up next picks this bag)</span></button>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-1.5 md:hidden">
        <StateChip state={bag.state} />
        <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
      </div>
    </div>

    <span aria-hidden="true" class="my-0.5 hidden w-px self-stretch bg-line md:row-span-2 md:block"></span>

    <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 sm:col-span-2 md:col-span-1 md:col-start-3 md:row-start-1">
      <a
        href={route(`/bags/${bag.id}`)}
        title={bag.name}
        class="line-clamp-2 min-w-0 text-[1.05rem] leading-snug font-semibold text-ink no-underline hover:underline pointer-coarse:underline pointer-coarse:decoration-line pointer-coarse:underline-offset-2"
      >{bag.name}</a>
      {#if place}<span class="text-[0.9rem] text-muted">{place}</span>{/if}
      <span class="hidden items-center gap-1.5 self-center md:inline-flex">
        <StateChip state={bag.state} />
        <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
      </span>
    </div>

    <p class="m-0 min-w-0 overflow-hidden text-[0.9rem] leading-snug text-muted sm:col-start-1 md:col-start-3 md:row-start-2">
      <span class="-ml-[1em] flex flex-wrap items-baseline gap-y-0.5">
        {#if reasonInfo}
          <span data-rest-slot class={`inline-flex max-w-full items-baseline ${urgencyClass}`}>{@render sep()}<span>{reasonInfo.text}</span></span>
          {#if slot !== "rest"}
            <span data-rest-fallback class="inline-flex max-w-full items-baseline">{@render sep()}<span>{fallback}</span></span>
          {/if}
        {:else}
          <span class="inline-flex max-w-full items-baseline">{@render sep()}<span>{fallback}</span></span>
        {/if}
        {#if bag.days_rested !== null}
          <span class="inline-flex max-w-full items-baseline whitespace-nowrap tabular-nums" title={restTitle}>
            {@render sep()}<span>{bag.days_rested} {bag.days_rested === 1 ? "day" : "days"} rested</span>
          </span>
        {/if}
      </span>
    </p>

    <div class="flex shrink-0 items-center justify-start pt-0.5 sm:col-start-2 sm:row-start-3 sm:justify-end sm:pt-0 md:col-start-4 md:row-start-1 md:row-span-2 md:pl-2">
      {#if waiting}
        {@render actionButton(waitingLabel, true, slot === "rest" ? undefined : "rest")}
        {#if slot !== "rest"}
          {@render actionButton(actionLabel, false, "fallback")}
        {/if}
      {:else}
        {@render actionButton(actionLabel, false)}
      {/if}
    </div>
  </div>

  <p data-up-next-error role="alert" class="m-0 hidden text-[0.82rem] text-danger"></p>

  <div id={whyId} popover tabindex="-1" data-up-next-why="" class="up-next-why">
    {#if reasonInfo}
      <p data-rest-slot class="m-0">
        Up next picks from unopened bags: past peak first, then peak ending soonest, frozen at peak, ready, and closest to ready.
      </p>
      {#if slot !== "rest"}
        <p data-rest-fallback class="m-0">With rest windows off, Up next picks your most rested unopened bag.</p>
      {/if}
    {:else}
      <p class="m-0">With rest windows off, Up next picks your most rested unopened bag.</p>
    {/if}
    <p class="mt-2 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.82rem] text-muted">
      <a href={route("/help/queue")} class="font-medium text-accent underline underline-offset-2 hover:text-ink">Queue help</a>
      {#if readyCount > 1 && useRest}
        <a
          href={route("/?view=sealed")}
          data-rest-slot
          class="font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
        >View all {readyCount} ready</a>
      {/if}
      {#if !reasonInfo}
        <a
          href={route("/settings/rest")}
          class="font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
        >Rest settings</a>
      {:else if slot !== "rest"}
        <a
          href={route("/settings/rest")}
          data-rest-fallback
          class="font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
        >Rest settings</a>
      {/if}
    </p>
  </div>
</section>
