<script lang="ts">
  import { route } from "../lib/client";
  import RestDays from "../components/bags/RestDays.svelte";
  import StateChip from "../components/bags/StateChip.svelte";
  import RoasterChart from "../components/RoasterChart.svelte";
  import { type Bag } from "../lib/db/bags";
  import { plural } from "../lib/ui";
  import type { loadRoasters } from "./Roasters";
  export let data: Awaited<ReturnType<typeof loadRoasters>>;
  const { bags, stats } = data;
  const groups = [
    ...Map.groupBy(
      bags.filter((b) => b.state !== "empty"),
      (b: Bag) => b.roaster?.name ?? "No roaster",
    ),
  ].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
</script>

<div class="page-head">
  <h1 class="page-title">Roasters</h1>
</div>

<RoasterChart bars={stats.roasters} threshold={stats.settings.other_threshold} />

<h2 class="mt-8 mb-4 text-[1.25rem]">On hand by roaster</h2>
{#if groups.length === 0}<p class="muted m-0">No bags on hand.</p>{:else}<div
    class="grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] items-start gap-4"
  >
    {#each groups as [name, list]}<section data-group class="rounded-md border border-line bg-surface px-[1.1rem] py-4">
        <h3 class="mb-[0.6rem] flex items-baseline justify-between text-[1.15rem]">
          {#if list[0]?.roaster}<a class="text-ink no-underline hover:underline" href={route(`/all?roaster=${list[0].roaster.id}`)}>
              {name}
            </a>{:else}{name}{/if}{" "}
          <span class="muted text-[0.85rem] font-normal tabular-nums">{plural(list.length, "bag")}</span>
        </h3>
        <ul class="m-0 grid list-none gap-2 p-0">
          {#each list as bag}<li class="grid grid-cols-[4.25rem_1fr_auto] items-center gap-[0.6rem]">
              <span class="justify-self-start"><StateChip state={bag.state} /></span>
              <a class="text-ink no-underline hover:underline" href={route(`/bags/${bag.id}`)}>{bag.name}</a>
              <RestDays {bag} />
            </li>{/each}
        </ul>
      </section>{/each}
  </div>{/if}
