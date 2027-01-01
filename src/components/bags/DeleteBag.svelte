<script lang="ts">
  import { NETWORK_ERROR, actions, demo, navigate, onNavFailed, route } from "../../lib/client";
  import { tick } from "svelte";
  import { queueToast } from "../../lib/toast";

  let { id, title, onDeleted }: { id: number; title: string; onDeleted?: () => void } = $props();

  let confirming = $state(false);
  let busy = $state(false);
  let deleted = $state(false);
  let navFailed = $state(false);
  let error = $state("");
  let trigger = $state<HTMLButtonElement>();
  let keepBtn = $state<HTMLButtonElement>();
  let leaveLink = $state<HTMLAnchorElement>();

  $effect(() =>
    onNavFailed(() => {
      if (!busy && !deleted) return;
      busy = false;
      if (deleted) {
        confirming = false;
        navFailed = true;
        void tick().then(() => leaveLink?.focus());
      }
    }),
  );

  async function remove() {
    busy = true;
    error = "";
    let succeeded = false;
    try {
      const res = await actions.bags.delete({ id });
      if (res.error) {
        error = res.error.message;
        return;
      }
      succeeded = true;
      deleted = true;
      onDeleted?.();
      const deletedId = res.data?.deletedId;
      queueToast({
        message: `Deleted ${title}.`,
        ...(typeof deletedId === "number" && { undo: { type: "restore", id: deletedId } }),
      });
      navigate("/all");
    } catch {
      error = NETWORK_ERROR;
    } finally {
      if (!succeeded) busy = false;
    }
  }

  function keep() {
    confirming = false;
    void tick().then(() => trigger?.focus());
  }
</script>

<section class="mt-5 grid gap-3 rounded-md border border-line bg-surface p-5 sm:p-6" aria-labelledby="delete-bag-heading">
  <h2 id="delete-bag-heading" class="panel-heading">Delete bag</h2>
  {#if deleted && navFailed}
    <p class="m-0 font-ui text-ui text-muted">This bag was deleted, but we couldn’t open All bags while offline.</p>
    <div>
      <a
        bind:this={leaveLink}
        class="btn btn-quiet no-underline"
        href={route("/all")}
        onclick={(e) => {
          e.preventDefault();
          navigate("/all");
        }}
      >
        Go to All bags
      </a>
    </div>
  {:else if confirming}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="flex flex-wrap items-center gap-2 font-ui text-ui" onkeydown={(e) => e.key === "Escape" && keep()}>
      <span class="text-muted">Delete this bag?</span>
      <button type="button" class="btn btn-danger" disabled={busy} onclick={remove}>Yes, delete</button>
      <button bind:this={keepBtn} type="button" class="btn btn-quiet" onclick={keep}>Keep</button>
    </div>
  {:else}
    <p class="m-0 font-ui text-ui text-muted">{demo ? "Removes this bag and its history. You can undo it right after." : "Removes this bag and its history. You can undo it right after, or restore it for 30 days in Settings, under Account."}</p>
    <div>
      <button
        bind:this={trigger}
        type="button"
        class="btn btn-danger"
        onclick={() => {
          confirming = true;
          void tick().then(() => keepBtn?.focus());
        }}
      >
        Delete bag
      </button>
    </div>
  {/if}
  {#if error}<p class="note note-error" role="alert">{error}</p>{/if}
</section>
