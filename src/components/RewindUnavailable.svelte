<script lang="ts">
  import { route } from "../lib/client";
  import { REWIND_MIN_DAYS } from "../lib/rewind-dates";
  import { plural } from "../lib/ui";

  let {
    reason,
    daysRemaining = null,
  }: {
    reason: "disabled" | "insufficient_history";
    daysRemaining?: number | null;
  } = $props();

  const unlockDays = REWIND_MIN_DAYS + 1;
  const clampedRemaining = $derived(
    daysRemaining === null ? null : Math.min(unlockDays, Math.max(1, Math.round(daysRemaining))),
  );
  const elapsedDays = $derived(clampedRemaining === null ? null : unlockDays - clampedRemaining);
  const progressPct = $derived(
    elapsedDays === null ? 0 : Math.round((elapsedDays / unlockDays) * 10000) / 100,
  );
</script>

<div class="page-head mx-auto w-full max-w-[44rem]">
  <h1 class="page-title">Off Roast Rewind</h1>
</div>

<section
  aria-labelledby="rewind-unavailable-heading"
  class="mx-auto w-full max-w-[44rem] rounded-md border border-line bg-surface p-7 font-ui sm:p-9"
>
  {#if reason === "disabled"}
    <h2 id="rewind-unavailable-heading" class="rewind-heading m-0 text-ink">
      Yearly Rewind is turned off
    </h2>
    <p class="mt-3 mb-7 text-body text-pretty text-muted">
      You’ve turned off Yearly Rewind in Settings. Turn it back on any time to see your year-in-coffee recap.
    </p>
    <div class="flex flex-wrap items-center gap-x-3.5 gap-y-3">
      <a class="btn" href={route("/settings/app#rewind")}>Open Settings</a>
      <a class="btn btn-quiet" href={route("/stats")}>Back to Stats</a>
      <a
        class="inline-flex items-center pointer-coarse:min-h-11 text-ui text-muted underline underline-offset-4 transition-colors duration-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none sm:ml-0.5"
        href="/help/rewind"
      >
        How Rewind works
      </a>
    </div>
  {:else}
    <h2 id="rewind-unavailable-heading" class="rewind-heading m-0 text-ink">
      Rewind unlocks after {REWIND_MIN_DAYS} full days of roasts
    </h2>
    {#if clampedRemaining !== null && elapsedDays !== null}
      <p class="mt-3 mb-7 text-body text-pretty text-muted">
        Off Roast Rewind builds your year-in-coffee recap once your oldest bag’s roast date is more than {REWIND_MIN_DAYS} days ago. You have {plural(clampedRemaining, "day")} to go based on your oldest logged roast.
      </p>
      <div class="mb-7">
        <div
          role="progressbar"
          aria-label={`${elapsedDays} of ${unlockDays} days`}
          aria-valuemin={0}
          aria-valuemax={unlockDays}
          aria-valuenow={elapsedDays}
          class="mb-2.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken"
        >
          <div class="h-full rounded-full bg-accent" style={`width: ${progressPct}%`}></div>
        </div>
        <p class="m-0 text-label text-muted">
          <span class="tabular-nums">{elapsedDays}</span> of <span class="tabular-nums">{unlockDays}</span> days, <span class="tabular-nums">{clampedRemaining}</span> {clampedRemaining === 1 ? "day" : "days"} to go
        </p>
      </div>
    {:else}
      <p class="mt-3 mb-7 text-body text-pretty text-muted">
        Off Roast Rewind builds your year-in-coffee recap once your oldest bag’s roast date is more than {REWIND_MIN_DAYS} days ago. Add a bag with a roast date to start the clock.
      </p>
    {/if}
    <div class="flex flex-wrap items-center gap-x-3.5 gap-y-3">
      <a class="btn" href={route("/add")}>Add a bag</a>
      <a class="btn btn-quiet" href={route("/stats")}>Back to Stats</a>
      <a
        class="inline-flex items-center pointer-coarse:min-h-11 text-ui text-muted underline underline-offset-4 transition-colors duration-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none sm:ml-0.5"
        href="/help/rewind"
      >
        How Rewind works
      </a>
    </div>
  {/if}
</section>
