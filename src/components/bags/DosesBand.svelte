<script lang="ts">
  import { actions } from "astro:actions";
  import { untrack } from "svelte";
  import { reloadWithToast } from "../../lib/toast";
  import { formatDate, plural } from "../../lib/ui";
  import { daysBetween } from "../../shared/dates";
  import Icon from "../Icon.svelte";

  let { id, name, since, today }: { id: number; name: string; since: string; today: string } = $props();

  let pickDate = $state(false);
  let thawDate = $state(untrack(() => today));
  let busy = $state(false);
  let error = $state("");

  async function thaw() {
    busy = true;
    error = "";
    const result = await actions.bags.thaw({ id, today: thawDate });
    if (result.error) {
      busy = false;
      error = result.error.message;
      return;
    }
    reloadWithToast({ message: `${name} thawed.`, undo: { type: "freeze", id, doses: true } });
  }
</script>

<div class="grid gap-2 border-b border-line bg-sunken px-5 py-3 font-ui">
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span class="tone-purple grid size-8 shrink-0 place-items-center rounded-full bg-tone-bg text-tone-fg">
      <Icon name="snowflake" size={17} />
    </span>
    <div class="min-w-0 flex-[1_1_14rem]">
      <p class="m-0 text-[0.95rem] font-semibold text-ink">Frozen in single doses</p>
      <p class="m-0 text-[0.82rem] text-muted">Since {formatDate(since)} / {plural(daysBetween(since, today), "day")}</p>
    </div>
    <div class="grid justify-items-end gap-1 text-[0.82rem] max-sm:ml-11 max-sm:justify-items-start">
      <button
        type="button"
        class="btn btn-small btn-quiet bg-surface hover:border-muted hover:bg-[color-mix(in_srgb,var(--color-surface)_85%,var(--color-ink))]"
        disabled={busy || !thawDate}
        onclick={thaw}
      >
        <Icon name="sun" size={16} />
        {thawDate && thawDate !== today ? `Thaw on ${formatDate(thawDate)}` : "Thaw doses"}
      </button>
      {#if pickDate}
        <div class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-2 text-muted">
            <span>Thaw date</span>
            <input class="field field-small" type="date" min={since} max={today} bind:value={thawDate} />
          </label>
          <button
            type="button"
            class="inline-flex items-center border-0 bg-transparent px-1 text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2"
            onclick={() => {
              pickDate = false;
              thawDate = today;
            }}
          >
            Cancel
          </button>
        </div>
      {:else}
        <button
          type="button"
          class="inline-flex items-center border-0 bg-transparent p-0 text-muted hover:text-ink pointer-coarse:min-h-11"
          onclick={() => (pickDate = true)}
        >
          Thaw on another date…
        </button>
      {/if}
    </div>
  </div>
  {#if error}<p class="note note-error m-0" role="alert">{error}</p>{/if}
</div>
