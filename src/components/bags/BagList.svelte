<script lang="ts">
  import { route } from "../../lib/client";
  import { bagTablePrimary, bagTitle, usesExplicitName } from "../../shared/bag-title";
  import FrozenDoses from "./FrozenDoses.svelte";
  import { dosesSince } from "../../shared/rest";
  import type { Bag } from "../../lib/db/bags";
  import { bagImageSrc, formatDate, formatGrams } from "../../lib/ui";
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
  const hasPlainTags = (bag: Bag) => hasProcess(bag) || bag.varietals.length > 0;
  const tableColumns = $derived((coffeeName ? 8 : 7) + (menu ? 1 : 0));
  const thBase =
    "sticky top-0 border-b border-line bg-surface py-[0.7rem] text-left font-normal whitespace-nowrap text-muted first:rounded-tl-md last:rounded-tr-md";
  const th = `${thBase} z-10 px-2`;
  const tdBase = "border-b border-line py-2 align-middle group-last:border-b-0";
  const td = `${tdBase} px-2`;
</script>

{#snippet stateBadges(bag: Bag)}<div class="flex flex-nowrap items-center gap-1">
    <StateChip state={bag.state} />
    {#if dosesSince(bag)}
      <FrozenDoses since={dosesSince(bag)} />{/if}
  </div>{/snippet}

{#snippet bagName(bag: Bag)}
  {#if coffeeName}
    {const title = $derived(titleOf(bag))}
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <a
        class="inline-flex min-h-6 min-w-6 max-w-full items-center font-body text-base leading-tight font-semibold text-ink no-underline hover:underline"
        href={route(`/bags/${bag.id}`)}
        data-bag-image={bagImageSrc(bag) ?? undefined}
        title={title}
      >
        {title}
      </a>
      {#if bag.id === upNextId}<span class="text-label font-semibold whitespace-nowrap text-accent">Up next</span>{/if}
    </div>
    {#if bag.roaster && (usesExplicitName(bag, true) || title !== bag.roaster.name)}<a
        class="inline-flex min-h-6 min-w-6 max-w-full items-center wrap-anywhere text-ui leading-snug text-muted no-underline hover:text-ink hover:underline"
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
        class="inline-flex min-h-6 min-w-6 max-w-full items-center font-body text-base leading-tight font-semibold text-ink no-underline hover:underline"
        href={route(`/bags/${bag.id}`)}
        data-bag-image={bagImageSrc(bag) ?? undefined}
        title={primary.text}
      >
        {primary.text}
      </a>
      {#if bag.id === upNextId}<span class="text-label font-semibold whitespace-nowrap text-accent">Up next</span>{/if}
    </div>
    {#if bag.roaster && !primary.usedRoaster}<a
        class="inline-flex min-h-6 min-w-6 max-w-full items-center wrap-anywhere text-ui leading-snug text-muted no-underline hover:text-ink hover:underline"
        href={route(`/all?roaster=${bag.roaster.id}`)}
        aria-label={`Filter History by ${bag.roaster.name}`}
        title={`Filter History by ${bag.roaster.name}`}
      >
        {bag.roaster.name}
      </a>{/if}
  {/if}
{/snippet}

{#snippet cardIdentity(bag: Bag)}
  {const primary = $derived(coffeeName ? null : bagTablePrimary(bag))}
  {const title = $derived(primary ? primary.text : titleOf(bag))}
  {const explicit = $derived(usesExplicitName(bag, coffeeName))}
  {const showRoaster = $derived(
    Boolean(bag.roaster && (primary ? !primary.usedRoaster : explicit || title !== bag.roaster.name)),
  )}
  {const showOrigin = $derived(Boolean(explicit && bag.origin))}
  <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
    <a
      class="inline-flex min-h-6 min-w-6 max-w-full items-center font-body text-card leading-tight font-semibold text-ink no-underline hover:underline"
      href={route(`/bags/${bag.id}`)}
      data-bag-image={bagImageSrc(bag) ?? undefined}
      title={title}
    >
      {title}
    </a>
    {#if bag.id === upNextId}<span class="text-label font-semibold whitespace-nowrap text-accent">Up next</span>{/if}
  </div>
  {#if showRoaster || showOrigin}<p class="m-0 mt-0.5 text-ui leading-snug text-muted">
      {#if showRoaster && bag.roaster}<a
          class="inline-flex min-h-6 min-w-6 items-center wrap-anywhere text-muted no-underline hover:text-ink hover:underline"
          href={route(`/all?roaster=${bag.roaster.id}`)}
          aria-label={`Filter History by ${bag.roaster.name}`}
          title={`Filter History by ${bag.roaster.name}`}
        >{bag.roaster.name}</a>{/if}{#if showRoaster && showOrigin}<span aria-hidden="true">{" / "}</span>{/if}{#if showOrigin && bag.origin}<span class="sr-only">{"Origin: "}</span><span title={bag.origin.name}>{bag.origin.name}</span>{/if}
    </p>{/if}
{/snippet}

{#snippet processChips(bag: Bag)}<TagChips tags={bag.processing}>
    <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
  </TagChips>{/snippet}

{#snippet roastMeta(bag: Bag)}<span>{formatDate(bag.roast_date)}</span> {#if roast(bag) || showAmount}<span
      class="text-label tabular-nums text-[color-mix(in_srgb,var(--color-muted)_80%,var(--color-surface))]"
    >
      {#if roast(bag)}<span title={levelTitle(bag)}>{roast(bag)}</span>{/if}
      {#if showAmount}
        {#if roast(bag)} / {/if}
        {formatGrams(bag.amount_g)}
      {/if}
    </span>{/if}{/snippet}

{#snippet card(bag: Bag)}<li
    data-bag-card
    class="grid gap-[0.3rem] rounded-md border border-line bg-surface px-3.5 py-3 wrap-anywhere"
  >
    <div class="flex items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-1">
        <span class="sr-only">State: </span>
        <StateChip state={bag.state} />
        {#if dosesSince(bag)}
          <FrozenDoses since={dosesSince(bag)} />{/if}
      </div>
      <div>
        <span class="sr-only">Rested: </span>
        <RestDays {bag} />
      </div>
    </div>
    <div>{@render cardIdentity(bag)}</div>
    <div class="my-0.5 empty:hidden"><RestRuler {bag} /></div>
    {#if hasPlainTags(bag)}<div>
        <span class="chips" data-tag-list>
          {#if hasProcess(bag)}
            <span class="sr-only">Process: </span>
            <CaffeineChip caffeine={bag.caffeine} decafMethod={bag.decaf_method} lowCafReason={bag.low_caf_reason} compact />
            {#each bag.processing as t}<span data-tag-item class="chip chip-plain" title={t.name}>{t.name}</span>{/each}
          {/if}
          {#if bag.varietals.length > 0}
            <span class="sr-only">Variety: </span>
            {#each bag.varietals as t}<span data-tag-item class="chip chip-plain" title={t.name}>{t.name}</span>{/each}
          {/if}
        </span>
      </div>{/if}
    {#if bag.tasting_notes.length > 0}<div>
        <span class="sr-only">Tasting notes: </span>
        <TagChips tags={bag.tasting_notes} colored />
      </div>{/if}
    <div class="mt-0.5 flex items-center justify-between gap-3 text-muted">
      <div class="flex flex-wrap items-baseline gap-x-1.5 leading-snug">
        {#if bag.roast_date}<span class="sr-only">Roasted: </span>{/if}
        {@render roastMeta(bag)}
      </div>
      {#if menu}
        <BagMenuButton {bag} {coffeeName} shared />
      {/if}
    </div>
  </li>{/snippet}

{#snippet row(bag: Bag)}<tr data-bag-row class="group">
    <td data-bag-cell="state" class={td}>{@render stateBadges(bag)}</td>
    <td data-name-cell class={`${td} max-w-[14rem] min-w-[8.5rem] wrap-break-word xl:min-w-36`}>{@render bagName(bag)}</td>
    <td data-bag-cell="rested" class={td}>
      <div class={`grid gap-1${hasRulers ? " min-w-[7.25rem] xl:min-w-32" : ""}`}>
        <div data-bag-rest-days><RestDays {bag} /></div>
        <div data-bag-rest-ruler class="empty:hidden"><RestRuler {bag} /></div>
      </div>
    </td>
    {#if coffeeName}<td data-bag-cell="origin" class={td}>{#if bag.origin}<span class="text-ink" title={bag.origin.name}>{bag.origin.name}</span>{/if}</td>{/if}
    <td data-bag-cell="process" class={td}>{#if hasProcess(bag)}<div class="chips-fit min-w-[9.5rem] max-w-[11rem]" data-tag-clamp data-tag-singular="process" data-tag-plural="processes">
          {@render processChips(bag)}
        </div>{/if}</td>
    <td data-bag-cell="variety" class={`${td}${coffeeName ? " hidden xl:table-cell" : ""}`}>{#if bag.varietals.length > 0}<div class="chips-fit w-[6.75rem]" data-tag-clamp data-tag-singular="variety" data-tag-plural="varieties">
          <TagChips tags={bag.varietals} />
        </div>{/if}</td>
    <td data-bag-cell="notes" class={td}>{#if bag.tasting_notes.length > 0}<div class="w-[9.5rem] xl:w-[11.5rem]" data-tag-clamp data-tag-singular="tasting note" data-tag-plural="tasting notes">
          <TagChips tags={bag.tasting_notes} colored />
        </div>{/if}</td>
    <td data-bag-cell="roasted" class={`${td} whitespace-nowrap text-muted`}>
      <div class="grid gap-0.5 leading-snug">{@render roastMeta(bag)}</div>
    </td>
    {#if menu}<td data-bag-cell="actions" class={`${tdBase} sticky right-0 z-[1] bg-surface pr-2 pl-1.5 text-right`}>
        <BagMenuButton {bag} {coffeeName} shared />
      </td>{/if}
  </tr>{/snippet}

<div data-bag-cards class="font-ui text-ui lg:hidden">
  {#if !group || group.at > 0}
    <ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
      {#each group ? bags.slice(0, group.at) : bags as bag}{@render card(bag)}{/each}
    </ul>
  {/if}
  {#if group}
    <div class={group.at > 0 ? "mt-5" : undefined}>
      <h2 class="m-0 mb-3 font-ui text-ui font-semibold text-muted">{group.label}</h2>
      <ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
        {#each bags.slice(group.at) as bag}{@render card(bag)}{/each}
      </ul>
    </div>
  {/if}
</div>

<div data-bag-table-wrap class="hidden overflow-x-auto rounded-md border border-line bg-surface lg:block">
  <table data-bag-table class="w-full border-collapse font-ui text-ui">
    <thead>
      <tr>
        <th scope="col" class={th}>State</th>
        <th scope="col" class={th}>{coffeeName ? "Coffee / Roaster" : "Origin / Roaster"}</th>
        <th scope="col" class={th}>Rested</th>
        {#if coffeeName}<th scope="col" class={th}>Origin</th>{/if}
        <th scope="col" class={`${th} w-[10rem] xl:w-[11rem]`}>Process</th>
        <th scope="col" class={`${th}${coffeeName ? " hidden w-[7.75rem] xl:table-cell" : " w-[7.75rem]"}`}>Variety</th>
        <th scope="col" class={`${th} w-[10.5rem] xl:w-[12.5rem]`}>Tasting notes</th>
        <th scope="col" class={th}>Roasted</th>
        {#if menu}<th scope="col" data-bag-cell="actions" class={`${thBase} right-0 z-20 pr-2 pl-1.5`}>
            <span class="sr-only">Actions</span>
          </th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each group ? bags.slice(0, group.at) : bags as bag}{@render row(bag)}{/each}
    </tbody>
    {#if group}<tbody>
        <tr>
          <th scope="rowgroup" colspan={tableColumns} class="border-y border-line bg-sunken/60 px-2 py-1.5 text-left font-semibold text-muted">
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
