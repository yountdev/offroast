<script lang="ts">
  import { route } from "../../lib/client";
  import { bagFullTitle, bagSubtitle, bagTitle } from "../../shared/bag-title";
  import Icon from "../Icon.svelte";
  import { dosesSince } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";
  import { bagImageSrc, CAFFEINE_LABEL, caffeineSummary, formatDate } from "../../lib/ui";
  import BagMenuButton from "./BagMenuButton.svelte";
  import BagMenu from "./BagMenu.svelte";
  import RestRuler from "./RestRuler.svelte";
  import RoastLevelTag from "./RoastLevelTag.svelte";
  import TagChips from "./TagChips.svelte";

  interface Props {
    bag: Bag;
    roastLevel?: boolean;
    agtron?: boolean;
    coffeeName?: boolean;
  }

  let { bag, roastLevel = false, agtron = false, coffeeName = true }: Props = $props();
  const title = $derived(bagTitle(bag, coffeeName));
  const fullTitle = $derived(bagFullTitle(bag, coffeeName));
  const place = $derived(bagSubtitle(bag, coffeeName));
  const active = $derived(bag.state !== "empty");
  const notes = $derived(active ? bag.tasting_notes.slice(0, 3) : []);
  const since = $derived(dosesSince(bag));
  const dosesTitle = $derived(since ? `Frozen as doses since ${formatDate(since)}` : null);
  const paused = $derived(bag.state === "frozen" || since !== null);
  const restText = $derived(
    `${bag.days_rested} days rested${since ? `, doses frozen since ${formatDate(since)}` : bag.state === "frozen" ? ", paused while frozen" : ""}`,
  );
  const caffeineTitle = $derived(bag.decaf_method || bag.low_caf_reason ? (caffeineSummary(bag) ?? undefined) : undefined);
  const level = $derived(roastLevel ? bag.roast_level : null);
  const reading = $derived(agtron ? bag.agtron : null);
  const showRoast = $derived(level !== null || reading !== null);
  const hasTags = $derived(bag.caffeine !== "regular" || showRoast);
  const extraNotes = $derived(active ? Math.max(0, bag.tasting_notes.length - notes.length) : 0);
</script>

<li
  data-board-card
  data-id={bag.id}
  data-state={bag.state}
  data-bag-name={fullTitle}
  data-days-rested={bag.days_rested ?? ""}
  data-roast-date={bag.roast_date ?? ""}
  class="group/card relative grid gap-1 rounded-md border border-line bg-surface px-3.5 py-2.5 transition-colors duration-150 motion-reduce:transition-none hover:border-muted/60"
>
  <div class="flex items-baseline justify-between gap-3">
    <a
      draggable="false"
      class="min-w-0 text-ui leading-snug font-semibold text-ink no-underline hover:underline pointer-coarse:after:absolute pointer-coarse:after:inset-0 pointer-coarse:after:rounded-md"
      href={route(`/bags/${bag.id}`)}
      data-bag-image={bagImageSrc(bag) ?? undefined}
    >
      {title}
    </a>
    {#if active}{#if bag.days_rested !== null}<span
          class="inline-flex shrink-0 items-baseline gap-1 font-ui text-label whitespace-nowrap"
          title={dosesTitle ?? restText}
        >
          <span class="sr-only">{restText}</span>
          {#if since}<span class="tone-purple inline-flex self-center text-tone-fg" aria-hidden="true">
              <Icon name="test-tube" size={15} />
            </span>{/if}
          <span aria-hidden="true"><strong class={`text-body leading-none font-bold tabular-nums ${paused ? "text-muted" : "text-ink"}`}>{bag.days_rested}</strong><span class="text-muted">d</span></span>
        </span>{/if}{:else}<span class="muted m-0 shrink-0 text-label whitespace-nowrap">
        {bag.roast_date ? formatDate(bag.roast_date) : "No roast date"}
      </span>{/if}
  </div>

  <div class="flex min-w-0 items-center gap-2">
    <p class="muted m-0 min-w-0 truncate text-label leading-snug">{place}</p>
    {#if hasTags}<span class="flex shrink-0 items-center gap-[0.3rem]">
        {#if bag.caffeine !== "regular"}<span class="tag-mini" title={caffeineTitle}>{CAFFEINE_LABEL[bag.caffeine]}</span>{/if}
        {#if showRoast}
          <RoastLevelTag {level} agtron={reading} />{/if}
      </span>{/if}
    <div
      class="relative z-10 ml-auto shrink-0 -my-1 pointer-coarse:-mr-1.5 lg:opacity-80 lg:transition-opacity lg:duration-150 lg:motion-reduce:transition-none lg:group-hover/card:opacity-100 lg:group-focus-within/card:opacity-100"
    >
      <BagMenuButton {bag} compact {coffeeName} />
      <BagMenu {bag} {coffeeName} />
    </div>
  </div>

  <div class="mt-1 empty:hidden"><RestRuler {bag} /></div>

  {#if notes.length > 0}<div class="mt-1 flex flex-wrap items-center gap-[0.3rem]">
      <TagChips tags={notes} colored />
      {#if extraNotes > 0}<span class="muted font-ui text-micro tabular-nums">{`+${extraNotes}`}</span>{/if}
    </div>{/if}
</li>
