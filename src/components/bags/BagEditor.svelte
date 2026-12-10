<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import type { Bag, Freeze } from "../../lib/db/bags";
  import { daysBetween } from "../../shared/dates";
  import BagForm from "./BagForm.svelte";
  import { bagValues, type BagValues, type PickerLists } from "./types";

  let { bag, lists, today }: { bag: Bag; lists: PickerLists; today: string } = $props();

  let moveDate = $state(untrack(() => today));
  let busy = $state(false);
  let error = $state("");
  let editing = $state<number | null>(null);
  let draft = $state({ started_on: "", ended_on: "" });
  let confirmRemove = $state<number | null>(null);
  let confirmDelete = $state(false);

  const frozen = $derived(bag.state === "frozen");
  const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const show = (iso: string) => dateFormat.format(new Date(`${iso}T00:00:00Z`));

  async function act(work: () => Promise<{ error?: { message: string } }>, after = () => location.reload()) {
    busy = true;
    error = "";
    const result = await work();
    if (result.error) {
      busy = false;
      error = result.error.message;
      return;
    }
    after();
  }

  async function save(values: BagValues) {
    const { state, ...rest } = values;
    const { error } = await actions.bags.update({ id: bag.id, ...rest, ...(frozen ? {} : { state }), today });
    if (error) return error.message;
    location.reload();
    return null;
  }

  function startEdit(f: Freeze) {
    editing = f.id;
    confirmRemove = null;
    draft = { started_on: f.started_on, ended_on: f.ended_on ?? "" };
  }

  const saveFreeze = (f: Freeze) =>
    act(() =>
      actions.bags.editFreeze({
        id: f.id,
        started_on: draft.started_on,
        ...(f.ended_on === null ? {} : { ended_on: draft.ended_on }),
        today,
      }),
    );
</script>

<section class="mb-3 flex flex-wrap items-end gap-[0.6rem]" aria-label="Freeze, thaw or empty">
  {#if bag.state !== "empty"}
    <label class="stack w-42">
      Date
      <input class="field" type="date" max={today} bind:value={moveDate} />
    </label>
    {#if frozen}
      <button class="btn" disabled={busy} onclick={() => act(() => actions.bags.thaw({ id: bag.id, today: moveDate }))}>
        Thaw
      </button>
    {:else}
      <button class="btn" disabled={busy} onclick={() => act(() => actions.bags.freeze({ id: bag.id, today: moveDate }))}>
        Freeze
      </button>
      <button
        class="btn btn-quiet"
        disabled={busy}
        onclick={() => act(() => actions.bags.update({ id: bag.id, state: "empty", today }))}
      >
        Mark empty
      </button>
    {/if}
  {:else}
    <p class="muted m-0">This bag is empty. Change its state below if that was a mistake.</p>
  {/if}
</section>
{#if error}<p class="note note-error" role="alert">{error}</p>{/if}

{#if bag.freezes.length}
  <section class="mt-6 rounded-2xl border border-line bg-surface p-5">
    <h2 class="mt-0 mb-4 text-[1.2rem]">Freezes</h2>
    <ul class="m-0 grid list-none gap-[0.6rem] p-0 font-ui">
      {#each bag.freezes as f (f.id)}
        <li class="flex flex-wrap items-center justify-between gap-2">
          {#if editing === f.id}
            <div class="flex flex-wrap items-end gap-[0.6rem]">
              <label class="stack">
                Frozen
                <input class="field" type="date" max={today} bind:value={draft.started_on} />
              </label>
              {#if f.ended_on !== null}
                <label class="stack">
                  Thawed
                  <input class="field" type="date" max={today} bind:value={draft.ended_on} />
                </label>
              {/if}
              <div class="flex flex-wrap gap-[0.4rem]">
                <button class="btn btn-small" disabled={busy} onclick={() => saveFreeze(f)}>Save</button>
                <button class="btn btn-small btn-quiet" onclick={() => (editing = null)}>Cancel</button>
              </div>
            </div>
          {:else}
            <span>
              {show(f.started_on)} to {f.ended_on ? show(f.ended_on) : "now"}
              <span class="muted">· {daysBetween(f.started_on, f.ended_on ?? today)} days</span>
            </span>
            <span class="flex flex-wrap gap-[0.4rem]">
              <button class="btn btn-small btn-quiet" onclick={() => startEdit(f)}>Edit dates</button>
              {#if f.ended_on !== null}
                {#if confirmRemove === f.id}
                  <button
                    class="btn btn-small btn-danger"
                    disabled={busy}
                    onclick={() => act(() => actions.bags.deleteFreeze({ id: f.id, today }))}>Remove it</button
                  >
                {:else}
                  <button class="btn btn-small btn-quiet" onclick={() => (confirmRemove = f.id)}>Remove</button>
                {/if}
              {/if}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<section class="mt-6 rounded-2xl border border-line bg-surface p-5">
  <h2 class="mt-0 mb-4 text-[1.2rem]">Details</h2>
  <BagForm initial={bagValues(bag)} {lists} {today} {frozen} submitLabel="Save changes" submit={save} />
</section>

<section class="mt-8 grid justify-items-start gap-[0.6rem] font-ui">
  {#if confirmDelete}
    <p class="m-0">Delete {bag.name} and its freeze history? This can't be undone.</p>
    <div class="flex flex-wrap gap-[0.4rem]">
      <button
        class="btn btn-danger"
        disabled={busy}
        onclick={() => act(() => actions.bags.delete({ id: bag.id }), () => location.assign("/all"))}
      >
        Delete bag
      </button>
      <button class="btn btn-quiet" onclick={() => (confirmDelete = false)}>Keep it</button>
    </div>
  {:else}
    <button class="btn btn-danger" onclick={() => (confirmDelete = true)}>Delete bag</button>
  {/if}
</section>
