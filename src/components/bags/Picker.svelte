<script lang="ts">
  import Icon from "../Icon.svelte";
  import { untrack } from "svelte";
  import { suggestTagCasing, type TagCasing } from "../../shared/casing";
  import type { PickerOption } from "./types";

  interface Props {
    label: string;
    options: PickerOption[];
    multiple?: boolean;
    colored?: boolean;
    casing?: TagCasing;
    value: string | null | string[];
    placeholder?: string;
    required?: boolean;
    invalid?: boolean;
    describedBy?: string;
  }

  let { label, options, multiple = false, colored = false, casing, value = $bindable(), placeholder, required = false, invalid = false, describedBy }: Props = $props();
  const effectivePlaceholder = $derived(placeholder ?? (multiple ? "Search or add…" : "Select or add…"));

  const uid = $props.id();
  const lc = (s: string) => s.toLocaleLowerCase();

  let query = $state(untrack(() => (multiple ? "" : ((value as string | null) ?? ""))));
  let open = $state(false);
  let active = $state(0);
  let escaped = false;
  let input: HTMLInputElement;

  // A single value changed from outside (cleared by another field) shows up in the box.
  $effect(() => {
    if (multiple) return;
    const next = (value as string | null) ?? "";
    untrack(() => {
      if (!open && lc(next) !== lc(query.trim())) query = next;
    });
  });

  const chosen = $derived(multiple ? (value as string[]) : []);
  const toneOf = (name: string) => options.find((o) => lc(o.name) === lc(name))?.tone ?? null;
  const isKnown = (name: string) => options.some((o) => lc(o.name) === lc(name));

  const casingHints = $derived.by(() => {
    if (!casing) return [];
    const current = multiple ? chosen : value ? [value as string] : [];
    const typed = query.trim();
    const candidates = typed && !current.some((c) => lc(c) === lc(typed)) ? [...current, typed] : current;
    return candidates
      .filter((name) => !isKnown(name))
      .map((name) => {
        const suggested = suggestTagCasing(name, casing);
        return suggested ? { name, suggested, committed: current.includes(name) } : null;
      })
      .filter((h): h is { name: string; suggested: string; committed: boolean } => Boolean(h));
  });

  function applySuggestion(name: string, suggested: string, committed: boolean) {
    if (committed) {
      if (multiple) value = chosen.map((c) => (c === name ? suggested : c));
      else {
        value = suggested;
        query = suggested;
      }
    } else {
      query = suggested;
    }
    input.focus();
  }

  const search = $derived.by(() => {
    const q = lc(query.trim());
    const taken = new Set(chosen.map(lc));
    const matched = options
      .filter((o) => !taken.has(lc(o.name)) && (!q || lc(o.name).includes(q)))
      .sort((a, b) => Number(lc(b.name).startsWith(q)) - Number(lc(a.name).startsWith(q)));
    const found = matched.slice(0, 40).map((o) => ({ name: o.name, tone: o.tone, isNew: false }));
    const typed = query.trim();
    const alreadyChosen = multiple && Boolean(typed) && taken.has(lc(typed));
    const known = options.some((o) => lc(o.name) === lc(typed)) || taken.has(lc(typed));
    const items = typed && !known ? [...found, { name: typed, tone: null, isNew: true }] : found;
    return { items, totalMatches: matched.length, truncated: matched.length > 40, alreadyChosen };
  });
  const items = $derived(search.items);

  $effect(() => {
    if (active >= items.length) active = Math.max(0, items.length - 1);
  });

  $effect(() => {
    if (!open || !items[active]) return;
    document.getElementById(`${uid}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  });

  function canonical(name: string) {
    return options.find((o) => lc(o.name) === lc(name))?.name ?? name.trim();
  }

  function choose(name: string) {
    const picked = canonical(name);
    if (multiple) {
      if (!chosen.some((c) => lc(c) === lc(picked))) value = [...chosen, picked];
      query = "";
      active = 0;
      input.focus();
    } else {
      value = picked;
      query = picked;
      open = false;
    }
  }

  function remove(name: string) {
    value = chosen.filter((c) => c !== name);
    input.focus();
  }

  function commitTyped() {
    const typed = query.trim();
    if (multiple) {
      if (typed) choose(typed);
    } else {
      value = typed ? canonical(typed) : null;
      query = (value as string | null) ?? "";
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      open = true;
      escaped = false;
      active = Math.min(active + 1, Math.max(0, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(active - 1, 0);
    } else if (event.key === "Enter") {
      if (open) {
        event.preventDefault();
        if (items[active]) choose(items[active].name);
        else commitTyped();
      } else if (multiple && query.trim()) {
        event.preventDefault();
        commitTyped();
      }
    } else if (event.key === "," && multiple) {
      event.preventDefault();
      commitTyped();
    } else if (event.key === "Escape") {
      event.preventDefault();
      open = false;
      escaped = true;
      query = multiple ? "" : ((value as string | null) ?? "");
    } else if (event.key === "Backspace" && multiple && !query && chosen.length) {
      value = chosen.slice(0, -1);
    }
  }
</script>

<div class="relative grid gap-[0.35rem]">
  <div class="flex items-baseline justify-between gap-2">
    <label class="stack" for={`${uid}-input`}>{label}</label>
    {#if required}<span id={`${uid}-req`} class="text-[0.82rem] text-muted">Required</span>{/if}
  </div>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class={`field flex h-auto cursor-text flex-wrap items-center gap-[0.3rem] py-[0.35rem] pr-2 ${multiple ? "pl-2 pointer-coarse:py-1" : "pl-[0.85rem] pointer-coarse:py-0"} ${invalid ? "border-danger focus-within:outline-danger" : "focus-within:outline-accent"} focus-within:outline-2 focus-within:outline-offset-2`}
    onclick={(e) => {
      if (e.target === e.currentTarget) input?.focus();
    }}
  >
    {#if multiple}
      {#each chosen as name (name)}
        {@const tone = colored ? toneOf(name) : null}
        <span class={tone ? `chip tone-${tone}` : "chip chip-plain"}>
          {name}
          <button type="button" class="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent px-[0.1rem] py-0 leading-none opacity-70 text-base text-inherit pointer-coarse:-my-1.5 pointer-coarse:-mr-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-label={`Remove ${name}`} onclick={() => remove(name)}><Icon name="x" size={14} /></button>
        </span>
      {/each}
    {/if}
    <input
      bind:this={input}
      id={`${uid}-input`}
      role="combobox"
      aria-expanded={open && (items.length > 0 || search.alreadyChosen)}
      aria-controls={open && (items.length > 0 || search.alreadyChosen) ? `${uid}-list` : undefined}
      aria-activedescendant={open && items[active] ? `${uid}-opt-${active}` : undefined}
      aria-autocomplete="list"
      aria-required={required ? "true" : undefined}
      aria-invalid={invalid ? "true" : undefined}
      aria-describedby={[required ? `${uid}-req` : null, describedBy].filter(Boolean).join(" ") || undefined}
      autocomplete="off"
      class={`min-h-8 w-0 min-w-24 scroll-mb-36 ${multiple ? "first:pl-[0.35rem] " : ""}flex-[1_1_6rem] border-0 bg-transparent font-ui text-ink outline-0 pointer-coarse:min-h-[calc(2.75rem-2px)]`}
      autocapitalize={casing === "sentence" ? "sentences" : "words"}
      placeholder={effectivePlaceholder}
      bind:value={query}
      oninput={() => {
        escaped = false;
        open = true;
        active = 0;
      }}
      onfocus={() => {
        escaped = false;
        open = true;
        active = 0;
      }}
      onblur={() => {
        open = false;
        if (!escaped) commitTyped();
        escaped = false;
      }}
      {onkeydown}
    />
    {#if !multiple && query}
      <button
        type="button"
        class="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent px-[0.1rem] py-0 leading-none opacity-70 text-muted pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-label={`Clear ${label}`}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => {
          query = "";
          value = null;
          input.focus();
        }}>
        <Icon name="x" />
      </button>
    {/if}
  </div>
  {#if open && (items.length || search.alreadyChosen)}
    <ul class="absolute top-full right-0 left-0 z-30 mt-1 mb-0 max-h-64 list-none overflow-y-auto rounded-md border border-line bg-surface p-[0.3rem] font-ui shadow-float" id={`${uid}-list`} role="listbox" aria-label={label}>
      {#each items as item, i (item.name + item.isNew)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={`${uid}-opt-${i}`}
          role="option"
          aria-selected={i === active}
          class="cursor-pointer rounded-md px-[0.6rem] py-[0.45rem] aria-selected:bg-sunken pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          onmousedown={(e) => e.preventDefault()}
          onclick={() => choose(item.name)}
          onmouseenter={() => (active = i)}
        >
          {#if item.isNew}
            <span class="font-semibold text-accent">Add “{item.name}”</span>
          {:else if colored}
            <span class={item.tone ? `chip tone-${item.tone}` : "chip chip-plain"}>{item.name}</span>
          {:else}
            {item.name}
          {/if}
        </li>
      {/each}
      {#if search.alreadyChosen}
        <li role="presentation" class="px-[0.6rem] py-[0.45rem] text-[0.82rem] text-muted">Already added</li>
      {/if}
      {#if search.truncated}
        <li role="presentation" class="mt-1 border-t border-line px-[0.6rem] pt-1.5 pb-1 text-[0.82rem] text-muted">
          Showing 40 of {search.totalMatches} — type to filter
        </li>
      {/if}
    </ul>
  {/if}
  {#if casingHints.length}
    <div class="grid gap-1 font-ui text-[0.82rem] text-muted" role="status">
      {#each casingHints as hint (hint.name)}
        <p class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            Usually {casing === "title" ? "Title Case" : "Sentence case"}: <strong class="font-medium text-ink">{hint.suggested}</strong>
          </span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-[0.82rem] font-semibold text-accent underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-1"
            onmousedown={(e) => e.preventDefault()}
            onclick={() => applySuggestion(hint.name, hint.suggested, hint.committed)}
          >
            Use “{hint.suggested}”
          </button>
        </p>
      {/each}
    </div>
  {/if}
</div>
