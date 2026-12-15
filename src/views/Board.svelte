<script lang="ts">
  import { route } from "../lib/client";
  import BoardCard from "../components/bags/BoardCard.svelte";
  import RestToggle from "../components/bags/RestToggle.svelte";
  import { compareByRoastDate } from "../lib/db/bags";
  import { plural, STATE_LABEL, STATE_TONE } from "../lib/ui";
  import type { BagState } from "../shared/rest";
  import type { loadBoard } from "./Board";
  export let data: Awaited<ReturnType<typeof loadBoard>>;
  const { bags, settings } = data;
  const BOARD_ORDER: BagState[] = ["open", "sealed", "frozen", "empty"];
  const columns = BOARD_ORDER.map((state) => {
    const list = bags.filter((b) => b.state === state);
    if (state === "empty") list.sort(compareByRoastDate);
    return { state, bags: list };
  });

  const firstActive = columns.find((c) => c.bags.length > 0)?.state ?? "open";

  const EMPTY_COPY: Record<BagState, string> = {
    sealed: "No sealed bags",
    open: "No open bags. Drag one here.",
    frozen: "No frozen bags",
    empty: "No empty bags",
  };
</script>

<div class="page-head">
  <h1 class="page-title">Board</h1>
  <RestToggle />
</div>
<div data-board-live role="status" aria-live="polite" class="sr-only"></div>
<div data-board-tabs role="group" aria-label="Board column" class="sticky top-0 z-20 -mx-5 mb-3 grid grid-cols-4 gap-1 bg-bg/95 px-5 py-2 font-ui backdrop-blur lg:hidden">
  {#each columns as col}<button
      type="button"
      data-board-tab={col.state}
      aria-pressed={col.state === firstActive}
      aria-controls={`col-${col.state}`}
      class={`tone-${STATE_TONE[col.state]} flex min-h-11 flex-col items-center justify-center rounded-md border border-line bg-surface px-1 text-[0.82rem] leading-tight text-muted aria-pressed:border-tone-fg aria-pressed:bg-tone-bg aria-pressed:font-semibold aria-pressed:text-tone-fg`}
    >
      <span>{STATE_LABEL[col.state]}</span>
      <span data-tab-count class="tabular-nums">{col.bags.length}</span>
    </button>{/each}
</div>
<div data-board data-active={firstActive} class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
  {#each columns as col}<section
      data-board-column={col.state}
      class={`rounded-md border-line bg-[color-mix(in_srgb,var(--tone-bg)_35%,var(--color-bg))] max-lg:bg-transparent lg:border lg:p-[0.9rem] tone-${STATE_TONE[col.state]}${col.state === "empty" ? " col-span-full" : ""}`}
      aria-labelledby={`col-${col.state}`}
    >
      <h2
        id={`col-${col.state}`}
        class="max-lg:sr-only sticky top-0 z-10 -mx-[0.9rem] -mt-[0.9rem] flex items-center justify-between gap-2 rounded-t-md bg-inherit px-[0.9rem] pt-[0.9rem] pb-[0.6rem] text-base"
      >
        <a
          class="chip text-[0.9rem] font-semibold no-underline decoration-1 underline-offset-2 hover:underline"
          href={route(`/all?state=${col.state}`)}
        >
          {STATE_LABEL[col.state]}
        </a>
        <span data-count class="font-ui tabular-nums text-muted">{col.bags.length}</span>
      </h2>
      {#if col.state === "empty"}{#if col.bags.length === 0}<p data-empty-placeholder class="muted m-0 text-[0.88rem]">
            {EMPTY_COPY[col.state]}
          </p>{:else}<details data-empty-details class="group">
            <summary
              class="muted inline-flex cursor-pointer items-center text-[0.9rem] hover:text-ink group-open:mb-[0.6rem] pointer-coarse:min-h-11"
            >
              <span data-empty-show class="group-open:hidden">{`Show ${plural(col.bags.length, "empty bag")}`}</span>
              <span data-empty-hide class="hidden group-open:inline">{`Hide ${plural(col.bags.length, "empty bag")}`}</span>
            </summary>
            <ul
              data-column-list
              class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] items-start gap-2 p-0"
            >
              {#each col.bags as bag}
                <BoardCard {bag} roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} />{/each}
            </ul>
          </details>{/if}{:else}{#if col.bags.length === 0}<p data-empty-placeholder class="muted m-0 text-[0.88rem]">
            {EMPTY_COPY[col.state]}
          </p>{:else}<ul data-column-list class="m-0 grid list-none gap-2 p-0">
            {#each col.bags as bag}
              <BoardCard {bag} roastLevel={settings.show_roast_level} agtron={settings.agtron_enabled} />{/each}
          </ul>{/if}{/if}
    </section>{/each}
</div>
