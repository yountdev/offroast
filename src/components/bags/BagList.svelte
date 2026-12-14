<script lang="ts">
  import { route } from "../../lib/client";
  import FrozenDoses from "./FrozenDoses.svelte";
  import { dosesSince } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";
  import { formatDate, formatGrams } from "../../lib/ui";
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
    group?: { at: number; label: string };
  }

  let { bags, menu = false, showAmount = false, roastLevel = false, agtron = false, group }: Props = $props();
  const hasRulers = $derived(bags.some((b) => b.rest && b.days_rested !== null && b.state !== "empty"));
  const agtronOf = (bag: Bag) => (agtron ? bag.agtron : null);
  const roast = (bag: Bag) =>
    bag.roast_level
      ? `${ROAST_LEVEL_SHORT[bag.roast_level]}${agtronOf(bag) !== null ? ` (${agtronOf(bag)})` : ""}`
      : agtronOf(bag) !== null
        ? `Agtron ${agtronOf(bag)}`
        : null;
  const levelLink = "text-inherit no-underline hover:text-ink hover:underline";
  const levelHref = (bag: Bag) => `/all?level=${bag.roast_level}`;
  const levelTitle = (bag: Bag) =>
    `${ROAST_LEVEL_LABEL[bag.roast_level!]} roast${agtronOf(bag) !== null ? `, Agtron ${agtronOf(bag)}` : ""}. Filter History by ${ROAST_LEVEL_LABEL[bag.roast_level!].toLowerCase()} roasts`;
  const place = (bag: Bag) => [bag.roaster?.name, bag.origin?.name].filter(Boolean).join(" / ");
  const th =
    "sticky top-0 z-10 border-b border-line bg-surface px-2.5 py-[0.7rem] text-left font-medium whitespace-nowrap text-muted first:rounded-tl-md last:rounded-tr-md";
  const td = "border-b border-line px-2.5 py-1.5 align-middle group-last:border-b-0";
</script>

<ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2 lg:hidden">
  {#each bags as bag, i}{#if group && i === group.at}<li class="col-span-full mt-2">
        <h2 class="m-0 font-ui text-[0.9rem] font-semibold text-muted">{group.label}</h2>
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
      <a data-bag-name class="text-[1.15rem] font-semibold text-ink no-underline hover:underline" href={route(`/bags/${bag.id}`)}>
        {bag.name}
      </a>
      {#if place(bag)}<p class="muted m-0 text-[0.92rem]">{place(bag)}</p>{/if}
      <div data-rest-slot class="my-1 empty:hidden"><RestRuler {bag} /></div>
      <div class="grid gap-[0.3rem]">
        <TagChips tags={[...bag.processing, ...bag.varietals]} />
        <TagChips tags={bag.tasting_notes} colored />
      </div>
      <div class="flex items-center justify-between gap-3 text-[0.88rem]">
        <span class="muted">
          <span class="whitespace-nowrap">{bag.roast_date ? `Roasted ${formatDate(bag.roast_date)}` : "No roast date"}</span>
          {#if roastLevel && roast(bag)}
            <span class="whitespace-nowrap">/ {#if bag.roast_level}<a
                  class={levelLink}
                  href={route(levelHref(bag))}
                  aria-label={levelTitle(bag)}
                  title={levelTitle(bag)}
                >
                  {roast(bag)}
                </a>{:else}{roast(bag)}{/if}</span>{/if}
          {#if showAmount} <span class="whitespace-nowrap">/ {formatGrams(bag.amount_g)}</span>{/if}
        </span>
        {#if menu}
          <BagMenu {bag} place="card" />{/if}
      </div>
    </li>{/each}
</ul>

{#snippet row(bag: Bag)}<tr data-bag-row class="group">
          <td class={td}>
            <div class="flex items-center gap-1">
              <StateChip state={bag.state} href={route(`/all?state=${bag.state}`)} />
              {#if dosesSince(bag)}
                <FrozenDoses since={dosesSince(bag)} />{/if}
            </div>
          </td>
          <td data-name-cell class={`${td} max-w-[14rem] min-w-40 break-words`}>
            <a
              class="line-clamp-2 min-w-0 font-body text-base leading-tight font-semibold text-ink no-underline hover:underline group-data-[row-expanded=true]:line-clamp-none"
              href={route(`/bags/${bag.id}`)}
              title={bag.name}
            >
              {bag.name}
            </a>
            {#if bag.roaster}<a
                class="mt-0.5 block max-w-full truncate text-[0.92rem] leading-snug text-muted no-underline hover:text-ink hover:underline"
                href={route(`/all?roaster=${bag.roaster.id}`)}
                aria-label={`Filter History by ${bag.roaster.name}`}
                title={`Filter History by ${bag.roaster.name}`}
              >
                {bag.roaster.name}
              </a>{/if}
          </td>
          <td class={td}>
            <div data-rest-cell class={`grid gap-1${hasRulers ? " min-w-32 xl:min-w-36" : ""}`}>
              <RestDays {bag} />
              <RestRuler {bag} />
            </div>
          </td>
          <td class={td}>
            {#if bag.origin}<a
                class="line-clamp-2 text-ink no-underline hover:underline group-data-[row-expanded=true]:line-clamp-none"
                href={route(`/all?origin=${bag.origin.id}`)}
                title={bag.origin.name}
              >
                {bag.origin.name}
              </a>{/if}
          </td>
          <td class={td}>
            <div class="chips-fit w-[5.75rem]" data-tag-clamp data-tag-singular="process" data-tag-plural="processes">
              <TagChips tags={bag.processing} filterKey="processing">
                <CaffeineChip
                  caffeine={bag.caffeine}
                  decafMethod={bag.decaf_method}
                  lowCafReason={bag.low_caf_reason}
                  compact
                  href={route(`/all?caffeine=${bag.caffeine}`)}
                />
              </TagChips>
            </div>
          </td>
          <td class={`${td} hidden xl:table-cell`}>
            <div class="chips-fit w-[7.5rem]" data-tag-clamp data-tag-singular="variety" data-tag-plural="varieties">
              <TagChips tags={bag.varietals} filterKey="varietal" />
            </div>
          </td>
          <td class={td}>
            <div class="w-[10.5rem] xl:w-[13rem]" data-tag-clamp data-tag-singular="tasting note" data-tag-plural="tasting notes">
              <TagChips tags={bag.tasting_notes} colored filterKey="note" />
            </div>
          </td>
          <td class={`${td} whitespace-nowrap text-muted`}>
            <div class="grid gap-0.5 leading-snug">
              <span>{formatDate(bag.roast_date)}</span>
              {#if (roastLevel && roast(bag)) || showAmount}<span
                  class="text-[0.82rem] tabular-nums text-[color-mix(in_srgb,var(--color-muted)_80%,var(--color-surface))]"
                >
                  {#if roastLevel && roast(bag)}{#if bag.roast_level}<a
                        class={levelLink}
                        href={route(levelHref(bag))}
                        aria-label={levelTitle(bag)}
                        title={levelTitle(bag)}
                      >
                        {roast(bag)}
                      </a>{:else}{roast(bag)}{/if}{/if}
                  {#if showAmount}
                    {#if roastLevel && roast(bag)} / {/if}
                    {formatGrams(bag.amount_g)}
                  {/if}
                </span>{/if}
            </div>
          </td>
          {#if menu}<td class={`${td} sticky right-0 bg-surface text-right`}>
              <BagMenu {bag} place="row" />
            </td>{/if}
        </tr>{/snippet}

<div class="hidden overflow-x-auto rounded-md border border-line bg-surface lg:block">
  <table data-bag-table class="w-full border-collapse font-ui text-[0.9rem]">
    <thead>
      <tr>
        <th class={th}>State</th>
        <th class={th}>Coffee / Roaster</th>
        <th class={th}>Rested</th>
        <th class={th}>Origin</th>
        <th class={`${th} w-28`}>Process</th>
        <th class={`${th} hidden w-[8.75rem] xl:table-cell`}>Variety</th>
        <th class={`${th} w-[11.75rem] xl:w-[14.25rem]`}>Tasting notes</th>
        <th class={th}>Roasted</th>
        {#if menu}<th class={th}>
            <span class="sr-only">Actions</span>
          </th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each group ? bags.slice(0, group.at) : bags as bag}{@render row(bag)}{/each}
    </tbody>
    {#if group}<tbody>
        <tr>
          <th scope="rowgroup" colspan={menu ? 9 : 8} class="border-y border-line bg-sunken/60 px-2.5 py-1.5 text-left font-semibold text-muted">
            {group.label}
          </th>
        </tr>
        {#each bags.slice(group.at) as bag}{@render row(bag)}{/each}
      </tbody>{/if}
  </table>
</div>
