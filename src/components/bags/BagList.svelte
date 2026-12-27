<script lang="ts">
  import { route } from "../../lib/client";
  import { bagSubtitle, bagTablePrimary, bagTitle, usesExplicitName } from "../../shared/bag-title";
  import FrozenDoses from "./FrozenDoses.svelte";
  import { dosesSince } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";
  import { formatDate, formatGrams } from "../../lib/ui";
  import BagMenuButton from "./BagMenuButton.svelte";
  import BagMenu from "./BagMenu.svelte";
  import CaffeineChip from "./CaffeineChip.svelte";
  import RestDays from "./RestDays.svelte";
  import RestRuler from "./RestRuler.svelte";
  import { ROAST_LEVEL_LABEL, ROAST_LEVEL_SHORT } from "../../shared/rest-window";
  import StateChip from "./StateChip.svelte";
  import TagChips from "./TagChips.svelte";

  interface Props {
    bags: Bag[];
    menu?: boolean;
    showAmount?: boolean;
    roastLevel?: boolean;
    agtron?: boolean;
    coffeeName?: boolean;
    group?: { at: number; label: string };
  }

  let { bags, menu = false, showAmount = false, roastLevel = false, agtron = false, coffeeName = true, group }: Props = $props();
  const hasRulers = $derived(bags.some((b) => b.rest && b.days_rested !== null && b.state !== "empty"));
  const agtronOf = (bag: Bag) => (agtron ? bag.agtron : null);
  const levelOf = (bag: Bag) => (roastLevel ? bag.roast_level : null);
  const roast = (bag: Bag) => {
    const level = levelOf(bag);
    const reading = agtronOf(bag);
    if (level) return `${ROAST_LEVEL_SHORT[level]}${reading !== null ? ` (${reading})` : ""}`;
    return reading !== null ? `Agtron ${reading}` : null;
  };
  const levelTitle = (bag: Bag) => {
    const level = levelOf(bag);
    return level ? `${ROAST_LEVEL_LABEL[level]} roast${agtronOf(bag) !== null ? `, Agtron ${agtronOf(bag)}` : ""}` : undefined;
  };
  const place = (bag: Bag) => bagSubtitle(bag, coffeeName, { includeRegion: true });
  const titleOf = (bag: Bag) => bagTitle(bag, coffeeName);
  const showMetaChips = (bag: Bag) => usesExplicitName(bag, coffeeName);
  const tableColumns = $derived((coffeeName ? 8 : 7) + (menu ? 1 : 0));
  const th =
    "sticky top-0 z-10 border-b border-line bg-surface px-2.5 py-[0.7rem] text-left font-normal whitespace-nowrap text-muted first:rounded-tl-md last:rounded-tr-md";
  const td = "border-b border-line px-2.5 py-1.5 align-middle group-last:border-b-0";
</script>

<ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2 lg:hidden">
  {#each bags as bag, i}{#if group && i === group.at}<li class="col-span-full mt-2">
        <h2 class="m-0 font-ui text-ui font-semibold text-muted">{group.label}</h2>
      </li>{/if}<li data-bag-card class="grid gap-[0.4rem] rounded-md border border-line bg-surface px-[1.1rem] py-4 wrap-anywhere [&_.chip]:whitespace-normal">
      <div class="flex items-center justify-between gap-3">
        <div class="chips">
          <StateChip state={bag.state} />
          {#if dosesSince(bag)}
            <FrozenDoses since={dosesSince(bag)} />{/if}
          <CaffeineChip caffeine={bag.caffeine} lowCafReason={bag.low_caf_reason} />
        </div>
        <RestDays {bag} />
      </div>
      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <a data-bag-name class="text-card font-semibold text-ink no-underline hover:underline" href={route(`/bags/${bag.id}`)}>
          {titleOf(bag)}
        </a>
      </div>
      {#if place(bag)}<p class="muted m-0 text-ui">{place(bag)}</p>{/if}
      <div class="my-1 empty:hidden"><RestRuler {bag} /></div>
      <div class="grid gap-[0.3rem]">
        {#if showMetaChips(bag)}<TagChips tags={[...bag.processing, ...bag.varietals]} />{/if}
        <TagChips tags={bag.tasting_notes} colored />
      </div>
      <div class="flex items-center justify-between gap-3 text-ui">
        <span class="muted min-w-0 overflow-hidden">
          <span class="-ml-[1em] flex flex-wrap">
            <span class="whitespace-nowrap">{@render sep(true)}{bag.roast_date ? `Roasted ${formatDate(bag.roast_date)}` : "No roast date"}</span>
            {#if roast(bag)}<span class="whitespace-nowrap" title={levelTitle(bag)}>{@render sep()}{roast(bag)}</span>{/if}
            {#if showAmount}<span class="whitespace-nowrap">{@render sep()}{formatGrams(bag.amount_g)}</span>{/if}
          </span>
        </span>
        {#if menu}
          <BagMenuButton {bag} {coffeeName} />{/if}
      </div>
    </li>{/each}
</ul>

{#snippet sep(lead = false)}<span class="inline-block w-[1em] text-center" aria-hidden={lead ? "true" : undefined}>/</span>{/snippet}

{#snippet row(bag: Bag)}<tr data-bag-row class="group">
          <td class={td}>
            <div class="flex flex-wrap items-center gap-1">
              <StateChip state={bag.state} />
              {#if dosesSince(bag)}
                <FrozenDoses since={dosesSince(bag)} />{/if}
            </div>
          </td>
          <td data-name-cell class={`${td} max-w-[14rem] min-w-40 break-words`}>
            {#if coffeeName}
              {@const title = titleOf(bag)}
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <a
                  class="line-clamp-2 min-w-0 font-body text-base leading-tight font-semibold text-ink no-underline hover:underline group-data-[row-expanded=true]:line-clamp-none"
                  href={route(`/bags/${bag.id}`)}
                  title={title}
                >
                  {title}
                </a>
              </div>
              {#if bag.roaster && (usesExplicitName(bag, true) || title !== bag.roaster.name)}<a
                  class="mt-0.5 block max-w-full truncate text-ui leading-6 text-muted no-underline hover:text-ink hover:underline"
                  href={route(`/all?roaster=${bag.roaster.id}`)}
                  aria-label={`Filter History by ${bag.roaster.name}`}
                  title={`Filter History by ${bag.roaster.name}`}
                >
                  {bag.roaster.name}
                </a>{/if}
            {:else}
              {@const primary = bagTablePrimary(bag)}
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <a
                  class="line-clamp-2 min-w-0 font-body text-base leading-tight font-semibold text-ink no-underline hover:underline group-data-[row-expanded=true]:line-clamp-none"
                  href={route(`/bags/${bag.id}`)}
                  title={primary.text}
                >
                  {primary.text}
                </a>
              </div>
              {#if bag.roaster && !primary.usedRoaster}<a
                  class="mt-0.5 block max-w-full truncate text-ui leading-6 text-muted no-underline hover:text-ink hover:underline"
                  href={route(`/all?roaster=${bag.roaster.id}`)}
                  aria-label={`Filter History by ${bag.roaster.name}`}
                  title={`Filter History by ${bag.roaster.name}`}
                >
                  {bag.roaster.name}
                </a>{/if}
            {/if}
          </td>
          <td class={td}>
            <div class={`grid gap-1${hasRulers ? " min-w-32 xl:min-w-36" : ""}`}>
              <RestDays {bag} />
              <RestRuler {bag} />
            </div>
          </td>
          {#if coffeeName}<td class={td}>
            {#if bag.origin}<span class="line-clamp-2 text-ink group-data-[row-expanded=true]:line-clamp-none" title={bag.origin.name}>
                {bag.origin.name}
              </span>{/if}
          </td>{/if}
          <td class={td}>
            <div class="chips-fit w-[6.75rem] xl:w-[7.5rem]" data-tag-clamp data-tag-singular="process" data-tag-plural="processes">
              <TagChips tags={bag.processing}>
                <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
              </TagChips>
            </div>
          </td>
          <td class={`${td}${coffeeName ? " hidden xl:table-cell" : ""}`}>
            <div class="chips-fit w-[7.5rem]" data-tag-clamp data-tag-singular="variety" data-tag-plural="varieties">
              <TagChips tags={bag.varietals} />
            </div>
          </td>
          <td class={td}>
            <div class="w-[10.5rem] xl:w-[13rem]" data-tag-clamp data-tag-singular="tasting note" data-tag-plural="tasting notes">
              <TagChips tags={bag.tasting_notes} colored />
            </div>
          </td>
          <td class={`${td} whitespace-nowrap text-muted`}>
            <div class="grid gap-0.5 leading-snug">
              <span>{formatDate(bag.roast_date)}</span>
              {#if roast(bag) || showAmount}<span
                  class="text-label tabular-nums text-[color-mix(in_srgb,var(--color-muted)_80%,var(--color-surface))]"
                >
                  {#if roast(bag)}<span title={levelTitle(bag)}>{roast(bag)}</span>{/if}
                  {#if showAmount}
                    {#if roast(bag)} / {/if}
                    {formatGrams(bag.amount_g)}
                  {/if}
                </span>{/if}
            </div>
          </td>
          {#if menu}<td class={`${td} sticky right-0 bg-surface text-right`}>
              <BagMenuButton {bag} {coffeeName} />
            </td>{/if}
        </tr>{/snippet}

<div class="hidden overflow-x-auto rounded-md border border-line bg-surface lg:block">
  <table data-bag-table class="w-full border-collapse font-ui text-ui">
    <thead>
      <tr>
        <th scope="col" class={th}>State</th>
        <th scope="col" class={th}>{coffeeName ? "Coffee / Roaster" : "Origin / Roaster"}</th>
        <th scope="col" class={th}>Rested</th>
        {#if coffeeName}<th scope="col" class={th}>Origin</th>{/if}
        <th scope="col" class={`${th} w-28`}>Process</th>
        <th scope="col" class={`${th}${coffeeName ? " hidden w-[8.75rem] xl:table-cell" : " w-[8.75rem]"}`}>Variety</th>
        <th scope="col" class={`${th} w-[11.75rem] xl:w-[14.25rem]`}>Tasting notes</th>
        <th scope="col" class={th}>Roasted</th>
        {#if menu}<th scope="col" class={th}>
            <span class="sr-only">Actions</span>
          </th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each group ? bags.slice(0, group.at) : bags as bag}{@render row(bag)}{/each}
    </tbody>
    {#if group}<tbody>
        <tr>
          <th scope="rowgroup" colspan={tableColumns} class="border-y border-line bg-sunken/60 px-2.5 py-1.5 text-left font-semibold text-muted">
            {group.label}
          </th>
        </tr>
        {#each bags.slice(group.at) as bag}{@render row(bag)}{/each}
      </tbody>{/if}
  </table>
</div>

{#if menu}
  {#each bags as bag}<BagMenu {bag} {coffeeName} />{/each}
{/if}
