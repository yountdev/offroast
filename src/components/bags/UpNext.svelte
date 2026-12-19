<script lang="ts">
  import { route } from "../../lib/client";
  import type { Bag } from "../../lib/db/bags";
  import StateChip from "./StateChip.svelte";

  let { bag }: { bag: Bag } = $props();

  const inDays = (n: number) =>
    n < 7
      ? `${n} ${n === 1 ? "day" : "days"}`
      : `about ${Math.round(n / 7)} ${Math.round(n / 7) === 1 ? "week" : "weeks"}`;

  const stage = $derived(bag.rest?.stage ?? null);
  const left = $derived(bag.rest?.days_to_next ?? null);
  const frozen = $derived(bag.state === "frozen");
  const waiting = $derived(stage === "resting");
  const place = $derived([bag.roaster?.name, bag.origin?.name].filter(Boolean).join(" / "));

  const reason = $derived(
    stage === null
      ? null
      : frozen
        ? stage === "fading"
          ? "Frozen past peak"
          : stage === "peak"
            ? "Frozen in its peak window"
            : stage === "ready"
              ? "Frozen and ready"
              : "Frozen, still resting"
        : stage === "fading"
          ? "Past peak, drink soon"
          : stage === "peak"
            ? left !== null && left <= 7
              ? `In peak, ${inDays(left)} left`
              : "In its peak window"
            : stage === "ready"
              ? left !== null
                ? `Ready, peak in ${inDays(left)}`
                : "Ready"
              : left !== null
                ? `Nothing ready yet, ready in ${inDays(left)}`
                : "Nothing ready yet",
  );

  const urgencyClass = $derived(
    frozen
      ? ""
      : stage === "fading"
        ? "font-semibold text-danger"
        : stage === "peak" && left !== null && left <= 7
          ? "font-semibold text-accent"
          : "",
  );

  const fallback = $derived(
    bag.days_rested !== null ? "Most rested sealed or frozen bag" : "From your sealed and frozen bags",
  );
  const action = $derived(frozen ? "thaw-open" : "open");
  const actionLabel = $derived(frozen ? "Thaw & open" : "Open bag");
  const waitingLabel = $derived(frozen ? "Thaw & open anyway" : "Open bag anyway");
  const ariaLabel = $derived(`${frozen ? "Thaw and open" : "Open"} ${bag.name}`);
</script>

<section
  aria-labelledby="up-next"
  class="mb-4 flex flex-col gap-2.5 border-y border-line py-3 font-ui sm:flex-row sm:items-center sm:justify-between sm:gap-6"
>
  <div class="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
    <div class="flex shrink-0 items-center justify-between gap-3.5">
      <h2 id="up-next" class="m-0 text-[0.88rem] font-medium whitespace-nowrap text-muted">Up next</h2>
      <span class="sm:hidden"><StateChip state={bag.state} /></span>
      <span aria-hidden="true" class="hidden h-8 w-px shrink-0 bg-line sm:block"></span>
    </div>

    <div class="grid min-w-0 gap-0.5">
      <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <a
          href={route(`/bags/${bag.id}`)}
          class="text-[1.08rem] leading-snug font-semibold text-ink no-underline hover:underline"
        >{bag.name}</a>
        {#if place}<span class="text-[0.9rem] text-muted">{place}</span>{/if}
        <span class="hidden sm:inline-flex"><StateChip state={bag.state} /></span>
      </div>

      <p class="m-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[0.88rem] leading-snug text-muted">
        {#if reason}
          <span data-rest-slot class={urgencyClass}>{reason}</span>
          <span data-rest-fallback>{fallback}</span>
        {:else}
          <span>{fallback}</span>
        {/if}
        {#if bag.days_rested !== null}
          <span aria-hidden="true" class="text-line select-none">/</span>
          <span class="tabular-nums" title={frozen ? "Days rested, paused while frozen" : undefined}>
            {bag.days_rested} {bag.days_rested === 1 ? "day" : "days"} rested
          </span>
        {/if}
      </p>
    </div>
  </div>

  <div class="flex shrink-0 items-center justify-between gap-3.5 pt-0.5 sm:justify-end sm:pt-0">
    <a
      href={route("/help/queue")}
      class="text-[0.84rem] whitespace-nowrap text-muted hover:text-ink pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
      aria-label="Why this bag is up next"
    >Why?</a>
    {#if waiting}
      <button
        type="button"
        data-rest-slot
        class="btn btn-small btn-quiet"
        aria-label={ariaLabel}
        data-bag-action={action}
        data-id={bag.id}
        data-prev-state={bag.state}
        data-bag-name={bag.name}
      >{waitingLabel}</button>
      <button
        type="button"
        data-rest-fallback
        class="btn btn-small"
        aria-label={ariaLabel}
        data-bag-action={action}
        data-id={bag.id}
        data-prev-state={bag.state}
        data-bag-name={bag.name}
      >{actionLabel}</button>
    {:else}
      <button
        type="button"
        class="btn btn-small"
        aria-label={ariaLabel}
        data-bag-action={action}
        data-id={bag.id}
        data-prev-state={bag.state}
        data-bag-name={bag.name}
      >{actionLabel}</button>
    {/if}
  </div>
</section>
