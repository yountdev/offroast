<script lang="ts">
  import { untrack } from "svelte";
  import { NETWORK_ERROR, actions, onNavFailed } from "../../lib/client";
  import { deviceToday } from "../../lib/device-today.svelte";
  import { restoreFocus } from "../../lib/focus";
  import { reloadWithToast } from "../../lib/toast";
  import { formatDate, plural } from "../../lib/ui";
  import { daysBetween } from "../../shared/dates";
  import Icon from "../Icon.svelte";
  import LiveStatus from "../LiveStatus.svelte";

  let { id, name, since, today: serverToday }: { id: number; name: string; since: string; today: string } = $props();
  const day = deviceToday(untrack(() => serverToday));
  const today = $derived(day.value);

  let busy = $state(false);
  let error = $state("");
  let thawBtn = $state<HTMLButtonElement>();
  let refreshing = false;

  $effect(() =>
    onNavFailed(() => {
      if (!refreshing) return;
      refreshing = false;
      busy = false;
      if (document.activeElement === document.body) void restoreFocus(() => thawBtn);
    }),
  );

  async function thaw() {
    if (busy) return;
    const invoker =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : thawBtn;
    busy = true;
    error = "";
    let succeeded = false;
    try {
      const result = await actions.bags.thaw({ id, today });
      if (result.error) {
        error = result.error.message;
        return;
      }
      succeeded = true;
      refreshing = true;
      reloadWithToast({ message: `${name} thawed.`, tone: "open", undo: { type: "freeze", id, doses: true } });
    } catch {
      error = NETWORK_ERROR;
    } finally {
      if (!succeeded) {
        busy = false;
        if (document.activeElement === document.body) void restoreFocus(invoker, () => thawBtn);
      }
    }
  }
</script>

<div class="grid gap-2 border-b border-line bg-sunken px-5 py-3 font-ui">
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span class="tone-purple grid size-8 shrink-0 place-items-center rounded-full bg-tone-bg text-tone-fg">
      <Icon name="test-tube" size={17} />
    </span>
    <div class="min-w-0 flex-[1_1_14rem]">
      <p class="m-0 text-base font-semibold text-ink">Frozen as doses</p>
      <p class="m-0 text-label text-muted">Since {formatDate(since)} / {plural(daysBetween(since, today), "day")}</p>
    </div>
    <button
      bind:this={thawBtn}
      type="button"
      class="btn btn-small btn-quiet ml-auto bg-surface max-sm:ml-11 hover:border-muted hover:bg-[color-mix(in_srgb,var(--color-surface)_85%,var(--color-ink))]"
      aria-disabled={busy || undefined}
      onclick={thaw}
    >
      <Icon name="box-arrow-up" size={16} />
      Thaw doses
    </button>
  </div>
  <LiveStatus
    message={error}
    politeness="alert"
    visibility="visible"
    class="note note-error m-0 block empty:hidden"
  />
</div>
