<script lang="ts">
  import BoardCard from "../components/bags/BoardCard.svelte";
  import EmptyCollection from "../components/bags/EmptyCollection.svelte";
  import RestLegend from "../components/bags/RestLegend.svelte";
  import { BOARD_EMPTY_COPY } from "../lib/board-copy";
  import { STATE_LABEL, STATE_TONE } from "../lib/ui";
  import type { loadBoard } from "./Board";
  let { data }: { data: Awaited<ReturnType<typeof loadBoard>> } = $props();
  const { bags, settings } = $derived(data);
  const BOARD_ORDER = ["open", "sealed", "frozen"] as const;
  const columns = $derived(BOARD_ORDER.map((state) => ({ state, bags: bags.filter((b) => b.state === state) })));

  const firstActive = $derived(columns.find((c) => c.bags.length > 0)?.state ?? "open");
</script>

<div data-board-view>
  <div class="page-head">
    <h1 class="page-title">Board</h1>
    {#if bags.length > 0}
      <RestLegend class="max-sm:w-full" />
    {/if}
  </div>
  {#if bags.length === 0}
    <EmptyCollection isNew={data.isNew} />
  {:else}
    <div data-board-live role="status" aria-live="polite" class="sr-only"></div>
    <div data-board-tabs role="group" aria-label="Board column" class="sticky top-0 z-20 -mx-5 mb-3 grid grid-cols-3 gap-1 bg-bg/95 px-5 py-2 font-ui backdrop-blur lg:hidden">
      {#each columns as col}<button
          type="button"
          data-board-tab={col.state}
          aria-pressed={col.state === firstActive}
          aria-controls={`col-panel-${col.state}`}
          class={`tone-${STATE_TONE[col.state]} flex min-h-11 flex-col items-center justify-center rounded-md border border-line bg-surface px-1 text-label leading-tight text-muted aria-pressed:border-tone-fg aria-pressed:bg-tone-bg aria-pressed:font-semibold aria-pressed:text-tone-fg`}
        >
          <span>{STATE_LABEL[col.state]}</span>
          <span data-tab-count class="tabular-nums">{col.bags.length}</span>
        </button>{/each}
    </div>
    <div data-board data-active={firstActive} class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
      {#each columns as col}<section
          id={`col-panel-${col.state}`}
          data-board-column={col.state}
          class={`rounded-md border-line bg-[color-mix(in_srgb,var(--tone-bg)_35%,var(--color-bg))] max-lg:bg-transparent lg:border lg:p-[0.9rem] tone-${STATE_TONE[col.state]}`}
          aria-labelledby={`col-${col.state}`}
        >
          <h2
            id={`col-${col.state}`}
            class="max-lg:sr-only sticky top-0 z-10 -mx-[0.9rem] -mt-[0.9rem] flex items-center justify-between gap-2 rounded-t-md bg-inherit px-[0.9rem] pt-[0.9rem] pb-[0.6rem] text-base"
          >
            <span class="chip text-ui font-semibold">{STATE_LABEL[col.state]}</span>
            <span data-count class="font-ui tabular-nums text-muted">{col.bags.length}</span>
          </h2>
          {#if col.bags.length === 0}<p data-empty-placeholder class="muted m-0 text-ui">{BOARD_EMPTY_COPY[col.state].base}{#if BOARD_EMPTY_COPY[col.state].desktopHint}<span class="hidden lg:inline">{BOARD_EMPTY_COPY[col.state].desktopHint}</span>{/if}</p>{:else}<ul data-column-list class="m-0 grid list-none gap-2 p-0">
                {#each col.bags as bag}
                  <BoardCard {bag} roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} coffeeName={settings.coffee_name_enabled} />{/each}
              </ul>{/if}
        </section>{/each}
      <!-- Hidden, so dragging always offers Empty in the dock. -->
      <section data-board-column="empty" class={`tone-${STATE_TONE.empty}`} hidden><ul data-column-list></ul></section>
    </div>
  {/if}
</div>
