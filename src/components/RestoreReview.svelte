<script module lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import type { RestorePlan } from "../shared/restore-plan";

  export interface RestoreReviewDraft {
    skip: {
      bags: SvelteSet<number>;
      orders: SvelteSet<number>;
      subscriptions: SvelteSet<number>;
      notes: SvelteSet<number>;
    };
    update: SvelteSet<number>;
    openGroups: SvelteSet<string>;
    expanded: SvelteSet<string>;
    settingsOpen: boolean;
    settings: Record<string, boolean>;
  }

  export function createRestoreReviewDraft(plan: RestorePlan): RestoreReviewDraft {
    const draft = $state<RestoreReviewDraft>({
      skip: {
        bags: new SvelteSet<number>(),
        orders: new SvelteSet<number>(),
        subscriptions: new SvelteSet<number>(),
        notes: new SvelteSet<number>(),
      },
      update: new SvelteSet<number>(),
      openGroups: new SvelteSet<string>(),
      expanded: new SvelteSet<string>(),
      settingsOpen: false,
      settings: Object.fromEntries(plan.settings.map((s) => [s.key, s.take])),
    });
    return draft;
  }
</script>

<script lang="ts">
  import { tick, untrack } from "svelte";
  import { plural } from "../lib/ui";
  import type { PlanItem, RestoreChoices } from "../shared/restore-plan";
  import Icon from "./Icon.svelte";

  let {
    plan,
    draft,
    busy,
    error,
    onMerge,
    onBack,
  }: {
    plan: RestorePlan;
    draft?: RestoreReviewDraft;
    busy: boolean;
    error: string;
    onMerge: (choices: RestoreChoices) => void;
    onBack: () => void;
  } = $props();

  type Kind = "bags" | "orders" | "subscriptions" | "notes";

  const LIMIT = 6;
  const CHANGED_LIMIT = 3;
  // The parent keys this component on the review, so the draft can't change under it.
  const reviewDraft = untrack(() => draft ?? createRestoreReviewDraft(plan));

  const additions = $derived(
    (
      [
        { kind: "bags", title: "New bags", items: plan.bags.new },
        { kind: "notes", title: "Notes on your bags", items: plan.bags.notes },
        { kind: "orders", title: "New orders", items: plan.orders.new },
        { kind: "subscriptions", title: "New subscriptions", items: plan.subscriptions.new },
      ] as { kind: Kind; title: string; items: (PlanItem & { notes?: string[] })[] }[]
    )
      .filter((group) => group.items.length)
      .map((group) => ({ ...group, chosen: group.items.filter((i) => !reviewDraft.skip[group.kind].has(i.id)).length })),
  );

  const picked = (kind: Kind) => additions.find((group) => group.kind === kind)?.chosen ?? 0;
  const updating = $derived(plan.bags.changed.filter((bag) => reviewDraft.update.has(bag.id)).length);
  const settingCount = $derived(plan.settings.filter((s) => reviewDraft.settings[s.key]).length);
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
  const hasOrderOrSub = $derived(plan.orders.new.length > 0 || plan.subscriptions.new.length > 0);
  // Names tied to skippable items come and go with them; standalone names stay mergeable even if all items are skipped.
  const listsOnly = $derived(
    plan.lists.some((list) =>
      list.standalone !== undefined
        ? list.standalone.length > 0
        : list.label === "Sellers"
          ? !hasOrderOrSub
          : !plan.bags.new.length,
    ),
  );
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

  const settingsSummary = $derived.by(() => {
    const n = plan.settings.length;
    if (settingCount === 0) return `${plural(n, "setting")} ${n === 1 ? "differs" : "differ"}, keeping yours`;
    if (settingCount === n) return `${plural(n, "setting")} will use backup`;
    return `${settingCount} of ${n} using backup`;
  });

  let heading = $state<HTMLElement>();
  // The button that opened this list is gone, so focus moves to what replaced it.
  $effect(() => heading?.focus());

  let mergeButton = $state<HTMLButtonElement>();
  // Disabling the list while merging drops focus, so a failure hands it back to the button.
  let wasBusy = false;
  $effect(() => {
    if (busy) {
      wasBusy = true;
      return;
    }
    const finishedMerge = wasBusy;
    wasBusy = false;
    if (finishedMerge && error) mergeButton?.focus();
  });

  const tally = $derived({
    adds: total - updating - settingCount,
    overwrites: updating,
    settings: settingCount,
    keeps: plan.bags.changed.length - updating,
  });

  async function showAll(key: string, limit = LIMIT) {
    reviewDraft.expanded.add(key);
    await tick();
    document.querySelectorAll<HTMLInputElement>(`[data-list="${key}"] > li:nth-child(${limit + 1}) input`)[0]?.focus();
  }

  function toggleGroup(kind: Kind) {
    if (reviewDraft.openGroups.has(kind)) reviewDraft.openGroups.delete(kind);
    else reviewDraft.openGroups.add(kind);
  }

  const visible = <T,>(key: string, items: T[], limit = LIMIT) => (reviewDraft.expanded.has(key) ? items : items.slice(0, limit));

  function setAll(kind: Kind, items: PlanItem[], on: boolean) {
    for (const item of items) {
      if (on) reviewDraft.skip[kind].delete(item.id);
      else reviewDraft.skip[kind].add(item.id);
    }
  }

  function setAllSettings(on: boolean) {
    for (const s of plan.settings) reviewDraft.settings[s.key] = on;
  }

  function useBackup(id: number, on: boolean) {
    if (on) reviewDraft.update.add(id);
    else reviewDraft.update.delete(id);
  }

  function merge() {
    onMerge({
      skip: {
        bags: [...reviewDraft.skip.bags],
        orders: [...reviewDraft.skip.orders],
        subscriptions: [...reviewDraft.skip.subscriptions],
        notes: [...reviewDraft.skip.notes],
      },
      update: [...reviewDraft.update],
      settings: $state.snapshot(reviewDraft.settings),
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
        {#if backup === value}<span class="mr-1.5 flex shrink-0"><Icon name="check-circle" size={14} /></span>{/if}
        {value ? use : keep}
      </label>
    {/each}
  </div>
{/snippet}

{#snippet compare(label: string, yours: string, theirs: string, backup: boolean)}
  <div class="grid gap-x-3 text-label sm:grid-cols-[8rem_1fr_1fr]">
    <span class="text-muted">{label}</span>
    <span class={`wrap-anywhere ${backup ? "text-muted" : "font-semibold text-ink"}`}>
      <span class="font-normal text-muted sm:sr-only">Yours:</span>
      {yours}
    </span>
    <span class={`wrap-anywhere ${backup ? "font-semibold text-ink" : "text-muted"}`}>
      <span class="font-normal text-muted sm:sr-only">Backup:</span>
      {theirs}
    </span>
  </div>
{/snippet}

{#snippet more(key: string, count: number, limit = LIMIT)}
  {#if count > limit && !reviewDraft.expanded.has(key)}
    <button class="row-action -ml-2.5 justify-self-start py-2.5" type="button" onclick={() => showAll(key, limit)}>
      Show all {count}
    </button>
  {/if}
{/snippet}

<fieldset class="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 border-0 p-0 [&_:is(input,button)]:scroll-mb-40" disabled={busy}>
  <div class="grid gap-1">
    <h3 bind:this={heading} tabindex="-1" class="m-0 text-ui font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      {summary}
    </h3>
    {#if !nothingNew}
      <p class={`m-0 text-label ${updating ? "font-medium text-ink" : "text-muted"}`} aria-live="polite">
        {updating
          ? "Updating a bag overwrites its tasting notes and freeze history with the backup’s."
          : total || listsOnly
            ? "No bag or note is deleted."
            : "Choose what to take from the backup."}
      </p>
    {/if}
    {#if plan.problems.length}
      <div class="mt-2 grid gap-1.5 text-label text-muted">
        {#each plan.problems as problem, i (i)}
          <p class="m-0 wrap-anywhere"><span class="font-semibold text-ink">{problem.title}:</span> {problem.reason}</p>
        {/each}
      </div>
    {/if}
  </div>

{#if plan.bags.changed.length}
  <section class="border-t border-line" aria-labelledby="review-differs">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <h3 id="review-differs" class="m-0 text-ui font-semibold text-ink">
        Different from yours <span class="font-normal text-muted tabular-nums">{plan.bags.changed.length}</span>
      </h3>
      {#if plan.bags.changed.length > 1}
        <div class="flex gap-3">
          <button class="row-action -ml-2.5 whitespace-nowrap" type="button" onclick={() => plan.bags.changed.forEach((b) => useBackup(b.id, false))}>
            Keep all mine
          </button>
          <button class="row-action -mr-2.5 whitespace-nowrap" type="button" onclick={() => plan.bags.changed.forEach((b) => useBackup(b.id, true))}>
            Use backup for all
          </button>
        </div>
      {/if}
    </div>
    <ul class="m-0 list-none p-0" data-list="changed">
      {#each visible("changed", plan.bags.changed, CHANGED_LIMIT) as bag (bag.id)}
        <li class="grid gap-2.5 border-t border-line py-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="block text-ui font-medium text-ink wrap-anywhere">{bag.title}</span>
              <span class="block text-label text-muted wrap-anywhere">{bag.detail}</span>
            </div>
            {@render choice(`bag-${bag.id}`, `Which version of ${bag.title}`, reviewDraft.update.has(bag.id), (on) => useBackup(bag.id, on), "Keep mine", "Use backup")}
          </div>
          <div class="grid gap-1.5">
            <div class="hidden gap-x-3 text-label text-muted sm:grid sm:grid-cols-[8rem_1fr_1fr]" aria-hidden="true">
              <span></span><span>Yours</span><span>Backup</span>
            </div>
            {#each bag.differences as d (d.label)}
              {@render compare(d.label, d.yours, d.backup, reviewDraft.update.has(bag.id))}
            {/each}
          </div>
        </li>
      {/each}
    </ul>
    {@render more("changed", plan.bags.changed.length, CHANGED_LIMIT)}
  </section>
{/if}

{#if additions.length}
  <section class="border-t border-line" aria-labelledby="review-additions">
    <h3 id="review-additions" class="m-0 py-3 text-ui font-semibold text-ink">Will be added</h3>
    <ul class="m-0 list-none p-0">
      {#each additions as group (group.kind)}
        <li class="border-t border-line">
          <div class="flex min-h-11 items-center justify-between gap-2 py-2">
            <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1">
              <input
                type="checkbox"
                class="size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                checked={group.chosen === group.items.length}
                indeterminate={group.chosen > 0 && group.chosen < group.items.length}
                onchange={(e) => setAll(group.kind, group.items, e.currentTarget.checked)}
              />
              <span class="min-w-0 text-ui font-medium text-ink">
                {group.title}
                <span class="ml-1 font-normal text-muted tabular-nums">
                  {group.chosen === group.items.length ? group.items.length : `${group.chosen} of ${group.items.length}`}
                </span>
              </span>
            </label>
            <button
              class="row-action -mr-2.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap"
              type="button"
              aria-expanded={reviewDraft.openGroups.has(group.kind)}
              aria-controls={reviewDraft.openGroups.has(group.kind) ? `review-group-${group.kind}` : undefined}
              onclick={() => toggleGroup(group.kind)}
            >
              {reviewDraft.openGroups.has(group.kind) ? "Hide" : "Show"}
              <span class="sr-only"> {group.title.toLowerCase()}</span>
              <Icon name={reviewDraft.openGroups.has(group.kind) ? "caret-up" : "caret-down"} size={14} />
            </button>
          </div>
          {#if reviewDraft.openGroups.has(group.kind)}
            <div id={`review-group-${group.kind}`} class="pb-2 pl-7">
              <ul class="m-0 list-none p-0" data-list={group.kind}>
                {#each visible(group.kind, group.items) as item (item.id)}
                  <li class="border-t border-line">
                    <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 hover:bg-surface">
                      <input
                        type="checkbox"
                        class="mt-1 size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        checked={!reviewDraft.skip[group.kind].has(item.id)}
                        onchange={(e) => setAll(group.kind, [item], e.currentTarget.checked)}
                      />
                      <span class="min-w-0">
                        <span class="block text-ui text-ink wrap-anywhere">{item.title}</span>
                        <span class="block text-label text-muted wrap-anywhere">{item.detail}</span>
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
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if plan.settings.length}
  <section class="border-t border-line" aria-labelledby="review-settings">
    <div class="flex min-h-11 items-center justify-between gap-2 py-2.5">
      <div class="min-w-0">
        <h3 id="review-settings" class="m-0 text-ui font-semibold text-ink">Settings</h3>
        <p class="m-0 text-label text-muted tabular-nums">{settingsSummary}</p>
      </div>
      <button
        class="row-action -mr-2.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap"
        type="button"
        aria-expanded={reviewDraft.settingsOpen}
        aria-controls={reviewDraft.settingsOpen ? "review-settings-list" : undefined}
        onclick={() => (reviewDraft.settingsOpen = !reviewDraft.settingsOpen)}
      >
        {reviewDraft.settingsOpen ? "Hide" : "Review"}
        <span class="sr-only"> settings</span>
        <Icon name={reviewDraft.settingsOpen ? "caret-up" : "caret-down"} size={14} />
      </button>
    </div>
    {#if reviewDraft.settingsOpen}
      <div id="review-settings-list">
        {#if plan.settings.length > 1}
          <div class="flex justify-end gap-3 border-t border-line py-2">
            <button class="row-action whitespace-nowrap" type="button" onclick={() => setAllSettings(false)}>
              Keep all mine
            </button>
            <button class="row-action -mr-2.5 whitespace-nowrap" type="button" onclick={() => setAllSettings(true)}>
              Use backup for all
            </button>
          </div>
        {/if}
        <ul class="m-0 list-none p-0">
          {#each plan.settings as s (s.key)}
            <li class="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
              <span class="text-ui font-medium text-ink">{s.label}</span>
              {@render choice(`setting-${s.key}`, s.label, reviewDraft.settings[s.key], (on) => (reviewDraft.settings[s.key] = on), `Keep ${s.yours}`, `Use ${s.backup}`)}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </section>
{/if}

{#if plan.lists.length || same}
  <div class="grid gap-1.5 border-t border-line pt-3 text-label text-muted">
    {#each plan.lists as list (list.label)}
      {const tied = $derived(
        list.standalone !== undefined
          ? list.standalone.length < list.names.length
          : list.label === "Sellers"
            ? hasOrderOrSub
            : plan.bags.new.length > 0,
      )}
      <p class="m-0 wrap-anywhere">
        <span class="font-semibold text-ink">
          New {list.label.toLowerCase()}{tied
            ? list.label === "Sellers"
              ? ", if their orders or subscriptions are added"
              : ", if their bags are added"
            : ""}:
        </span>
        {list.names.join(", ")}
      </p>
    {/each}
    {#if same}
      <p class="m-0">Already the same, so left alone: {same}.</p>
    {/if}
  </div>
{/if}
</fieldset>

<div
  data-form-actions
  class="sticky bottom-0 z-10 -mx-4 -mb-5 grid gap-2 rounded-b-md border-t border-line bg-surface px-4 py-3 max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] sm:-mx-5 sm:px-5"
>
  {#if error}
    <p class="note note-error m-0">{error}</p>
  {/if}
  <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
    {#if plan.bags.changed.length}
      <p class="m-0 mr-auto text-label text-muted tabular-nums">
        Adds {tally.adds},
        <span class={tally.overwrites ? "font-semibold text-ink" : ""}>overwrites {tally.overwrites}</span>{#if tally.settings},
        changes {plural(tally.settings, "setting")}{/if},
        keeps {tally.keeps}
      </p>
    {/if}
    <div class="flex flex-wrap items-center justify-end gap-3">
      <button class="btn btn-quiet" type="button" disabled={busy} onclick={onBack}>Back</button>
      {#if !nothingNew}
        <button bind:this={mergeButton} class="btn" type="button" disabled={busy || (!total && !listsOnly)} onclick={merge}>
          {busy ? "Merging…" : total ? `Merge ${plural(total, "change")}` : "Merge"}
        </button>
      {/if}
    </div>
  </div>
</div>
