<script lang="ts">
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { plural } from "../lib/ui";
  import type { PlanItem, RestoreChoices, RestorePlan } from "../shared/restore-plan";

  let {
    plan,
    busy,
    onMerge,
    onBack,
  }: {
    plan: RestorePlan;
    busy: boolean;
    onMerge: (choices: RestoreChoices) => void;
    onBack: () => void;
  } = $props();

  type Kind = "bags" | "orders" | "subscriptions" | "notes";

  const LIMIT = 6;
  const skip = {
    bags: new SvelteSet<number>(),
    orders: new SvelteSet<number>(),
    subscriptions: new SvelteSet<number>(),
    notes: new SvelteSet<number>(),
  };
  const update = new SvelteSet<number>();
  const expanded = new SvelteSet<string>();
  let settings = $state(untrack(() => Object.fromEntries(plan.settings.map((s) => [s.key, s.take]))));

  const additions = $derived(
    (
      [
        { kind: "bags", title: "New bags", items: plan.bags.new },
        { kind: "notes", title: "New notes on your bags", items: plan.bags.notes },
        { kind: "orders", title: "New orders", items: plan.orders.new },
        { kind: "subscriptions", title: "New subscriptions", items: plan.subscriptions.new },
      ] as { kind: Kind; title: string; items: (PlanItem & { notes?: string[] })[] }[]
    )
      .filter((group) => group.items.length)
      .map((group) => ({ ...group, chosen: group.items.filter((i) => !skip[group.kind].has(i.id)).length })),
  );

  const picked = (kind: Kind) => additions.find((group) => group.kind === kind)?.chosen ?? 0;
  const updating = $derived(plan.bags.changed.filter((bag) => update.has(bag.id)).length);
  const settingCount = $derived(plan.settings.filter((s) => settings[s.key]).length);
  const total = $derived(additions.reduce((n, group) => n + group.chosen, 0) + updating + settingCount);
  const same = $derived(
    [
      plan.bags.same && plural(plan.bags.same, "bag"),
      plan.orders.same && plural(plan.orders.same, "order"),
      plan.subscriptions.same && plural(plan.subscriptions.same, "subscription"),
    ]
      .filter(Boolean)
      .join(", "),
  );
  const sentence = (parts: (string | 0)[]) => new Intl.ListFormat("en-US").format(parts.filter((p) => p !== 0));
  const newNames = $derived(plan.lists.length > 0);
  // Names used by new bags come and go with them, so on their own they only count when there are none.
  const listsOnly = $derived(newNames && !plan.bags.new.length);
  const nothingNew = $derived(!additions.length && !plan.bags.changed.length && !plan.settings.length && !newNames);
  const summary = $derived.by(() => {
    if (nothingNew) return "Your account already has everything in this file.";
    const adds = sentence([
      picked("bags") && plural(picked("bags"), "bag"),
      picked("orders") && plural(picked("orders"), "order"),
      picked("subscriptions") && plural(picked("subscriptions"), "subscription"),
      picked("notes") && `notes on ${plural(picked("notes"), "bag")}`,
    ]);
    const parts = [
      adds && `add ${adds}`,
      updating && `update ${plural(updating, "bag")}`,
      settingCount && `change ${plural(settingCount, "setting")}`,
    ].filter((p) => typeof p === "string" && p !== "");
    if (parts.length) return `Merging will ${new Intl.ListFormat("en-US").format(parts as string[])}.`;
    return listsOnly ? "Merging will add the new names below." : "Nothing is selected.";
  });

  let heading = $state<HTMLElement>();
  // The button that opened this list is gone, so focus moves to what replaced it.
  $effect(() => heading?.focus());

  const visible = <T,>(key: string, items: T[]) => (expanded.has(key) ? items : items.slice(0, LIMIT));

  function setAll(kind: Kind, items: PlanItem[], on: boolean) {
    for (const item of items) {
      if (on) skip[kind].delete(item.id);
      else skip[kind].add(item.id);
    }
  }

  function useBackup(id: number, on: boolean) {
    if (on) update.add(id);
    else update.delete(id);
  }

  function merge() {
    onMerge({
      skip: {
        bags: [...skip.bags],
        orders: [...skip.orders],
        subscriptions: [...skip.subscriptions],
        notes: [...skip.notes],
      },
      update: [...update],
      settings: $state.snapshot(settings),
    });
  }
</script>

{#snippet choice(name: string, label: string, backup: boolean, onpick: (backup: boolean) => void, keep: string, use: string)}
  <div class="flex max-w-full flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
    {#each [false, true] as value (value)}
      <label
        class={`inline-flex min-h-9 cursor-pointer items-center rounded-md border px-3 text-label wrap-anywhere focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent pointer-coarse:min-h-11 ${backup === value ? "border-ink bg-surface font-semibold text-ink" : "border-field text-muted hover:border-muted hover:text-ink"}`}
      >
        <input type="radio" {name} class="sr-only" checked={backup === value} onchange={() => onpick(value)} />
        {value ? use : keep}
      </label>
    {/each}
  </div>
{/snippet}

{#snippet compare(label: string, yours: string, theirs: string, backup: boolean)}
  <div class="grid grid-cols-2 gap-x-3 text-label sm:grid-cols-[8rem_1fr_1fr]">
    <span class="col-span-2 text-muted sm:col-span-1">{label}</span>
    <span class={`wrap-anywhere ${backup ? "text-muted" : "font-semibold text-ink"}`}>
      <span class="sr-only">Yours:</span>
      {yours}
    </span>
    <span class={`wrap-anywhere ${backup ? "font-semibold text-ink" : "text-muted"}`}>
      <span class="sr-only">Backup:</span>
      {theirs}
    </span>
  </div>
{/snippet}

{#snippet more(key: string, count: number)}
  {#if count > LIMIT && !expanded.has(key)}
    <button class="row-action justify-self-start py-2.5" type="button" onclick={() => expanded.add(key)}>
      Show all {count}
    </button>
  {/if}
{/snippet}

<fieldset class="m-0 grid min-w-0 gap-5 border-0 p-0 [&_input]:scroll-mb-40" disabled={busy}>
  <div class="grid gap-1">
    <h3 bind:this={heading} tabindex="-1" class="m-0 text-ui font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      {summary}
    </h3>
    {#if !nothingNew}
      <p class="m-0 text-label text-muted" aria-live="polite">
        {updating
          ? "Updating a bag overwrites its tasting notes and freeze history with the backup’s."
          : "No bag or note is deleted."}
      </p>
    {/if}
  </div>
{#if plan.bags.changed.length}
  <section class="border-t border-line" aria-labelledby="review-differs">
    <div class="flex flex-wrap items-center justify-between gap-2 py-3">
      <h3 id="review-differs" class="m-0 text-ui font-semibold text-ink">
        Different from yours <span class="font-normal text-muted tabular-nums">{plan.bags.changed.length}</span>
      </h3>
      {#if plan.bags.changed.length > 1}
        <div class="flex gap-3">
          <button class="row-action" type="button" onclick={() => plan.bags.changed.forEach((b) => useBackup(b.id, false))}>
            Keep all mine
          </button>
          <button class="row-action" type="button" onclick={() => plan.bags.changed.forEach((b) => useBackup(b.id, true))}>
            Use backup for all
          </button>
        </div>
      {/if}
    </div>
    <ul class="m-0 list-none p-0">
      {#each visible("changed", plan.bags.changed) as bag (bag.id)}
        <li class="grid gap-2.5 border-t border-line py-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="block text-ui font-medium text-ink">{bag.title}</span>
              <span class="block text-label text-muted">{bag.detail}</span>
            </div>
            {@render choice(`bag-${bag.id}`, `Which version of ${bag.title}`, update.has(bag.id), (on) => useBackup(bag.id, on), "Keep mine", "Use backup")}
          </div>
          <div class="grid gap-1.5">
            <div class="grid grid-cols-2 gap-x-3 text-label text-muted sm:grid-cols-[8rem_1fr_1fr]" aria-hidden="true">
              <span class="hidden sm:block"></span><span>Yours</span><span>Backup</span>
            </div>
            {#each bag.differences as d (d.label)}
              {@render compare(d.label, d.yours, d.backup, update.has(bag.id))}
            {/each}
          </div>
        </li>
      {/each}
    </ul>
    {@render more("changed", plan.bags.changed.length)}
  </section>
{/if}

{#if plan.settings.length}
  <section class="border-t border-line" aria-labelledby="review-settings">
    <h3 id="review-settings" class="m-0 py-3 text-ui font-semibold text-ink">Settings</h3>
    <ul class="m-0 list-none p-0">
      {#each plan.settings as s (s.key)}
        <li class="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
          <span class="text-ui font-medium text-ink">{s.label}</span>
          {@render choice(`setting-${s.key}`, s.label, settings[s.key], (on) => (settings[s.key] = on), `Keep ${s.yours}`, `Use ${s.backup}`)}
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#each additions as group (group.kind)}
  <section class="border-t border-line" aria-labelledby={`review-${group.kind}`}>
    <div class="flex flex-wrap items-center justify-between gap-2 py-3">
      <h3 id={`review-${group.kind}`} class="m-0 text-ui font-semibold text-ink">
        {group.title}
        <span class="font-normal text-muted tabular-nums">{group.chosen} of {group.items.length}</span>
      </h3>
      {#if group.items.length > 1}
        <button class="row-action" type="button" onclick={() => setAll(group.kind, group.items, group.chosen < group.items.length)}>
          {group.chosen < group.items.length ? "Select all" : "Select none"}
        </button>
      {/if}
    </div>
    <ul class="m-0 list-none p-0">
      {#each visible(group.kind, group.items) as item (item.id)}
        <li class="border-t border-line">
          <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 hover:bg-surface">
            <input
              type="checkbox"
              class="mt-1 size-4 shrink-0 accent-accent"
              checked={!skip[group.kind].has(item.id)}
              onchange={(e) => setAll(group.kind, [item], e.currentTarget.checked)}
            />
            <span class="min-w-0">
              <span class="block text-ui text-ink wrap-anywhere">{item.title}</span>
              <span class="block text-label text-muted">{item.detail}</span>
              {#if item.notes}
                {#each item.notes as note, i (i)}
                  <span class="mt-1 block text-label text-ink wrap-anywhere">{note}</span>
                {/each}
              {/if}
            </span>
          </label>
        </li>
      {/each}
    </ul>
    {@render more(group.kind, group.items.length)}
  </section>
{/each}

{#if plan.lists.length || plan.problems.length || same}
  <div class="grid gap-2 text-label text-muted">
    {#each plan.lists as list (list.label)}
      <p class="m-0 wrap-anywhere"><span class="font-semibold text-ink">New {list.label.toLowerCase()}{plan.bags.new.length ? " from added bags" : ""}:</span> {list.names.join(", ")}</p>
    {/each}
    {#each plan.problems as problem, i (i)}
      <p class="m-0 wrap-anywhere"><span class="font-semibold text-ink">{problem.title}:</span> {problem.reason}</p>
    {/each}
    {#if same}
      <p class="m-0">Already the same, so left alone: {same}.</p>
    {/if}
  </div>
{/if}
</fieldset>

<div class="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-sunken py-3 max-md:bottom-[calc(4rem+env(safe-area-inset-bottom))]">
  <button class="btn btn-quiet" type="button" disabled={busy} onclick={onBack}>Back</button>
  <button class="btn" type="button" disabled={busy || (!total && !listsOnly)} onclick={merge}>
    {busy ? "Merging…" : total ? `Merge ${plural(total, "change")}` : "Merge"}
  </button>
</div>
