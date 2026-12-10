<script lang="ts">
  import { untrack } from "svelte";
  import type { PickerOption } from "./types";

  interface Props {
    label: string;
    options: PickerOption[];
    multiple?: boolean;
    colored?: boolean;
    value: string | null | string[];
    placeholder?: string;
  }

  let { label, options, multiple = false, colored = false, value = $bindable(), placeholder = "" }: Props = $props();

  const uid = $props.id();
  const lc = (s: string) => s.toLocaleLowerCase();

  let query = $state(untrack(() => (multiple ? "" : ((value as string | null) ?? ""))));
  let open = $state(false);
  let active = $state(0);
  let input: HTMLInputElement;

  const chosen = $derived(multiple ? (value as string[]) : []);
  const toneOf = (name: string) => options.find((o) => lc(o.name) === lc(name))?.tone ?? "gray";

  const items = $derived.by(() => {
    const q = lc(query.trim());
    const taken = new Set(chosen.map(lc));
    const found = options
      .filter((o) => !taken.has(lc(o.name)) && (!q || lc(o.name).includes(q)))
      .sort((a, b) => Number(lc(b.name).startsWith(q)) - Number(lc(a.name).startsWith(q)))
      .slice(0, 40)
      .map((o) => ({ name: o.name, tone: o.tone, isNew: false }));
    const typed = query.trim();
    const known = options.some((o) => lc(o.name) === lc(typed)) || taken.has(lc(typed));
    return typed && !known ? [...found, { name: typed, tone: null, isNew: true }] : found;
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
      active = Math.min(active + 1, items.length - 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(active - 1, 0);
    } else if (event.key === "Enter") {
      if (!open && !multiple) return;
      event.preventDefault();
      if (items[active]) choose(items[active].name);
      else commitTyped();
    } else if (event.key === "," && multiple) {
      event.preventDefault();
      commitTyped();
    } else if (event.key === "Escape") {
      open = false;
    } else if (event.key === "Backspace" && multiple && !query && chosen.length) {
      value = chosen.slice(0, -1);
    }
  }
</script>

<div class="picker" class:multiple>
  <label class="stack" for={`${uid}-input`}>{label}</label>
  <div class="box field">
    {#if multiple}
      {#each chosen as name (name)}
        <span class={colored ? `chip tone-${toneOf(name)}` : "chip plain"}>
          {name}
          <button type="button" class="x" aria-label={`Remove ${name}`} onclick={() => remove(name)}>×</button>
        </span>
      {/each}
    {/if}
    <input
      bind:this={input}
      id={`${uid}-input`}
      role="combobox"
      aria-expanded={open && items.length > 0}
      aria-controls={`${uid}-list`}
      aria-activedescendant={open && items[active] ? `${uid}-opt-${active}` : undefined}
      aria-autocomplete="list"
      autocomplete="off"
      autocapitalize="words"
      {placeholder}
      bind:value={query}
      oninput={() => {
        open = true;
        active = 0;
      }}
      onfocus={() => {
        open = true;
        active = 0;
      }}
      onblur={() => {
        open = false;
        commitTyped();
      }}
      {onkeydown}
    />
    {#if !multiple && query}
      <button
        type="button"
        class="x clear"
        aria-label={`Clear ${label}`}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => {
          query = "";
          value = null;
          input.focus();
        }}>×</button
      >
    {/if}
  </div>
  {#if open && items.length}
    <ul class="list" id={`${uid}-list`} role="listbox" aria-label={label}>
      {#each items as item, i (item.name + item.isNew)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={`${uid}-opt-${i}`}
          role="option"
          aria-selected={i === active}
          class:active={i === active}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => choose(item.name)}
          onmouseenter={() => (active = i)}
        >
          {#if item.isNew}
            <span class="new">Add “{item.name}”</span>
          {:else if colored}
            <span class={`chip tone-${item.tone ?? "gray"}`}>{item.name}</span>
          {:else}
            {item.name}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .picker {
    position: relative;
    display: grid;
    gap: 0.35rem;
  }
  .box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    height: auto;
    padding: 0.35rem 0.5rem 0.35rem 0.85rem;
    cursor: text;
  }
  .multiple .box {
    padding-left: 0.5rem;
  }
  input {
    flex: 1 1 6rem;
    min-width: 6rem;
    min-height: 2rem;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--ink);
    font-family: var(--font-ui);
  }
  .box:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .x {
    padding: 0 0.1rem;
    border: 0;
    background: none;
    color: inherit;
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
    opacity: 0.7;
  }
  .clear {
    color: var(--muted);
    font-size: 1.2rem;
  }
  .list {
    position: absolute;
    z-index: 10;
    top: 100%;
    left: 0;
    right: 0;
    max-height: 16rem;
    overflow-y: auto;
    margin: 0.25rem 0 0;
    padding: 0.3rem;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--surface);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.15);
    font-family: var(--font-ui);
  }
  li {
    padding: 0.45rem 0.6rem;
    border-radius: 0.5rem;
    cursor: pointer;
  }
  li.active {
    background: var(--bg);
  }
  .new {
    color: var(--accent);
    font-weight: 600;
  }
</style>
