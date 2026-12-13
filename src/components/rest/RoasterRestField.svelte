<script lang="ts">
  import { actions, route } from "../../lib/client";
  import { untrack } from "svelte";
  import { showToast } from "../../lib/toast";
  import { plural, possessive } from "../../lib/ui";
  import { findRoaster } from "../../shared/roaster-catalog";

  let {
    id,
    name,
    days,
    bare = false,
    onsaved,
  }: { id: number; name: string; days: number | null; bare?: boolean; onsaved?: (days: number | null) => void } = $props();

  let value = $state(untrack(() => days?.toString() ?? ""));
  let saved = $state(untrack(() => days?.toString() ?? ""));
  let status = $state<"idle" | "saving" | "saved" | "invalid" | "failed">("idle");
  let timer: ReturnType<typeof setTimeout> | undefined;

  const errorId = $derived(`rest-error-${id}`);
  const hasError = $derived(status === "invalid" || status === "failed");
  const published = $derived(findRoaster(name));

  function usePublished(days: number) {
    value = String(days);
    commit();
  }

  $effect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (status === "saving" || value.trim() !== saved) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      clearTimeout(timer);
    };
  });

  function revert() {
    clearTimeout(timer);
    value = saved;
    status = "idle";
  }

  async function commit() {
    if (status === "saving") return;
    clearTimeout(timer);
    const text = value.trim();
    if (!/^[0-9]*$/.test(text) || Number(text) > 365) {
      status = "invalid";
      return;
    }
    const next = text === "" ? null : Number(text);
    value = next?.toString() ?? "";
    if (value === saved) return revert();

    status = "saving";
    try {
      const { error } = await actions.settings.setRoasterRest({ id, rest_min_days: next });
      if (error) throw error;
    } catch {
      status = "failed";
      return;
    }
    saved = value;
    status = "saved";
    onsaved?.(next);
    timer = setTimeout(() => {
      if (status === "saved") status = "idle";
    }, 2000);
    showToast(next === null ? `Cleared ${possessive(name)} rest.` : `${name} rests ${plural(next, "day")}.`);
  }
</script>

<div class={`grid gap-1.5 ${bare ? "justify-items-start" : "justify-items-end"}`}>
<span class="flex items-center gap-1.5 font-ui text-[0.85rem] text-muted">
  <label class="flex items-center gap-1.5">
    {#if !bare}<span>Min rest</span>{/if}
    <input
      class="field field-small w-16 px-2 text-right text-[0.95rem] tabular-nums"
      inputmode="numeric"
      pattern="[0-9]*"
      placeholder="Level"
      aria-label={`${name} minimum rest (days)`}
      aria-invalid={status === "invalid"}
      aria-describedby={hasError ? errorId : undefined}
      readonly={status === "saving"}
      bind:value
      oninput={() => {
        clearTimeout(timer);
        status = "idle";
      }}
      onkeydown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      onchange={() => {
        if (status === "idle") commit();
      }}
    />
    <span>days</span>
  </label>
  {#if status === "saving"}
    <span role="status">Saving…</span>
  {:else if status === "saved"}
    <span role="status">Saved</span>
  {/if}
</span>
{#if published?.rest_days != null && !hasError}
  <span class="flex flex-wrap items-center gap-x-1.5 font-ui text-[0.82rem] text-muted">
    <span>{name} says {published.stated}.</span>
    {#if published.url}
      <a class="text-ink underline" href={route(published.url)} target="_blank" rel="noopener noreferrer">Source</a>
    {/if}
    {#if value.trim() !== String(published.rest_days) && status !== "saving"}
      <button
        type="button"
        class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-ink underline pointer-coarse:min-h-11 pointer-coarse:px-1"
        onclick={() => usePublished(published.rest_days!)}
      >
        Use {published.rest_days}
      </button>
    {/if}
  </span>
{/if}
{#if hasError}
  <div class={`flex max-w-80 flex-wrap items-center gap-2 ${bare ? "" : "justify-end"}`}>
    <p class="note note-error m-0" role="alert" id={errorId}>
      {name}: {status === "invalid" ? "Enter 0 to 365 whole days or leave blank." : "Couldn’t save the minimum rest."}
    </p>
    {#if status === "failed"}
      <button type="button" class="btn btn-small" onclick={commit}>Retry</button>
    {/if}
    <button type="button" class="btn btn-small btn-quiet" onclick={revert}>Revert</button>
  </div>
{/if}
</div>
