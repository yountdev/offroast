<script lang="ts">
  import { route } from "../../lib/client";
  import { bagTablePrimary, bagTitle, usesExplicitName } from "../../shared/bag-title";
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
    upNextId?: number;
  }

  let { bags, menu = false, showAmount = false, roastLevel = false, agtron = false, coffeeName = true, group, upNextId }: Props = $props();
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
  const titleOf = (bag: Bag) => bagTitle(bag, coffeeName);
  const hasProcess = (bag: Bag) => bag.processing.length > 0 || bag.caffeine !== "regular";
  const tableColumns = $derived((coffeeName ? 8 : 7) + (menu ? 1 : 0));
  const th =
    "sticky top-0 z-10 border-b border-line bg-surface px-2.5 py-[0.7rem] text-left font-normal whitespace-nowrap text-muted first:rounded-tl-md last:rounded-tr-md";
  const td = "lg:border-b lg:border-line lg:px-2.5 lg:py-1.5 lg:align-middle lg:group-last:border-b-0";
</script>

{#snippet row(bag: Bag)}<tr data-bag-row class="group">
    <td data-bag-cell="state" class={td}>
      <div class="flex flex-wrap items-center gap-1">
        <StateChip state={bag.state} />
        {#if dosesSince(bag)}
          <FrozenDoses since={dosesSince(bag)} />{/if}
      </div>
    </td>
    <td data-name-cell class={`${td} break-words lg:max-w-[14rem] lg:min-w-40`}>
      {#if coffeeName}
        {const title = $derived(titleOf(bag))}
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <a
            class="min-w-0 font-body text-base leading-tight font-semibold text-ink no-underline hover:underline"
            href={route(`/bags/${bag.id}`)}
            title={title}
          >
            {title}
          </a>
          {#if bag.id === upNextId}<span class="text-label font-semibold whitespace-nowrap text-accent">Up next</span>{/if}
        </div>
        {#if bag.roaster && (usesExplicitName(bag, true) || title !== bag.roaster.name)}<a
            class="mt-0.5 block max-w-full wrap-anywhere text-ui leading-6 text-muted no-underline hover:text-ink hover:underline"
            href={route(`/all?roaster=${bag.roaster.id}`)}
            aria-label={`Filter History by ${bag.roaster.name}`}
            title={`Filter History by ${bag.roaster.name}`}
          >
            {bag.roaster.name}
          </a>{/if}
      {:else}
        {const primary = $derived(bagTablePrimary(bag))}
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <a
            class="min-w-0 font-body text-base leading-tight font-semibold text-ink no-underline hover:underline"
            href={route(`/bags/${bag.id}`)}
            title={primary.text}
          >
            {primary.text}
          </a>
          {#if bag.id === upNextId}<span class="text-label font-semibold whitespace-nowrap text-accent">Up next</span>{/if}
        </div>
        {#if bag.roaster && !primary.usedRoaster}<a
            class="mt-0.5 block max-w-full wrap-anywhere text-ui leading-6 text-muted no-underline hover:text-ink hover:underline"
            href={route(`/all?roaster=${bag.roaster.id}`)}
            aria-label={`Filter History by ${bag.roaster.name}`}
            title={`Filter History by ${bag.roaster.name}`}
          >
            {bag.roaster.name}
          </a>{/if}
      {/if}
    </td>
    <td data-bag-cell="rested" class={td}>
      <div class={`lg:grid lg:gap-1${hasRulers ? " lg:min-w-32 xl:min-w-36" : ""}`}>
        <div data-bag-rest-days><RestDays {bag} /></div>
        <div data-bag-rest-ruler class="empty:hidden"><RestRuler {bag} /></div>
      </div>
    </td>
    {#if coffeeName}<td data-bag-cell="origin" class={td}>{#if bag.origin}<span class="text-ink" title={bag.origin.name}>{bag.origin.name}</span>{/if}</td>{/if}
    <td data-bag-cell="process" class={td}>{#if hasProcess(bag)}<div class="chips-fit lg:w-[6.75rem] xl:w-[7.5rem]" data-tag-clamp data-tag-singular="process" data-tag-plural="processes">
          <TagChips tags={bag.processing}>
            <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
          </TagChips>
        </div>{/if}</td>
    <td data-bag-cell="variety" class={`${td}${coffeeName ? " lg:hidden xl:table-cell" : ""}`}>{#if bag.varietals.length > 0}<div class="chips-fit lg:w-[7.5rem]" data-tag-clamp data-tag-singular="variety" data-tag-plural="varieties">
          <TagChips tags={bag.varietals} />
        </div>{/if}</td>
    <td data-bag-cell="notes" class={td}>{#if bag.tasting_notes.length > 0}<div class="lg:w-[10.5rem] xl:w-[13rem]" data-tag-clamp data-tag-singular="tasting note" data-tag-plural="tasting notes">
          <TagChips tags={bag.tasting_notes} colored />
        </div>{/if}</td>
    <td data-bag-cell="roasted" class={`${td} text-muted lg:whitespace-nowrap`}>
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
    {#if menu}<td data-bag-cell="actions" class={`${td} lg:sticky lg:right-0 lg:bg-surface lg:text-right`}>
        <BagMenuButton {bag} {coffeeName} shared />
      </td>{/if}
  </tr>{/snippet}

<div class="lg:overflow-x-auto lg:rounded-md lg:border lg:border-line lg:bg-surface">
  <table data-bag-table class="w-full border-collapse font-ui text-ui">
    <thead class="max-lg:sr-only">
      <tr>
        <th scope="col" class={th}>State</th>
        <th scope="col" class={th}>{coffeeName ? "Coffee / Roaster" : "Origin / Roaster"}</th>
        <th scope="col" class={th}>Rested</th>
        {#if coffeeName}<th scope="col" class={th}>Origin</th>{/if}
        <th scope="col" class={`${th} w-28`}>Process</th>
        <th scope="col" class={`${th}${coffeeName ? " lg:hidden w-[8.75rem] xl:table-cell" : " w-[8.75rem]"}`}>Variety</th>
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
  <BagMenu shared />
{/if}
