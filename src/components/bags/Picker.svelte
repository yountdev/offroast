<script lang="ts">
  import Icon from "../Icon.svelte";
  import LiveStatus from "../LiveStatus.svelte";
  import { tick, untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import { suggestTagCasing, type TagCasing } from "../../shared/casing";
  import { spellingKey } from "../../shared/starter-options";
  import { dropSpot, move, type Box, type DropSpot } from "./reorder";
  import type { PickerOption } from "./types";

  interface Props {
    label: string;
    options: PickerOption[];
    multiple?: boolean;
    colored?: boolean;
    /** The color of a value that isn't in the list yet. */
    toneForNew?: (name: string) => string | null;
    /** The order of the values matters, so let people change it. */
    ordered?: boolean;
    casing?: TagCasing;
    value: string | null | string[];
    placeholder?: string;
    required?: boolean;
    invalid?: boolean;
    describedBy?: string;
    openOnFocus?: boolean;
    /** Render the suggestions list in normal flow instead of floating over controls below. */
    inlineDropdown?: boolean;
  }

  let { label, options, multiple = false, colored = false, toneForNew, ordered = false, casing, value = $bindable(), placeholder, required = false, invalid = false, describedBy, openOnFocus = true, inlineDropdown = false }: Props = $props();
  const effectivePlaceholder = $derived(placeholder ?? (multiple ? "Search or add…" : "Select or add…"));

  const uid = $props.id();
  const lc = (s: string) => s.toLocaleLowerCase();

  const MAX_LIST_HEIGHT = 256;
  const MIN_LIST_HEIGHT = 88;
  const VIEWPORT_MARGIN = 8;
  const DROPDOWN_GAP = 4;
  const DROPDOWN_CHROME = 12;

  let query = $state(untrack(() => (multiple ? "" : ((value as string | null) ?? ""))));
  let open = $state(false);
  let active = $state(0);
  let escaped = false;
  let input: HTMLInputElement;
  let listbox = $state<HTMLUListElement | undefined>();
  let notice = $state<HTMLDivElement | undefined>();
  let dropdownAbove = $state(false);
  let listMaxHeight = $state(MAX_LIST_HEIGHT);

  // A single value changed from outside (cleared by another field) shows up in the box.
  $effect(() => {
    if (multiple) return;
    const next = (value as string | null) ?? "";
    untrack(() => {
      if (!open && lc(next) !== lc(query.trim())) query = next;
    });
  });

  interface IndexedOption {
    option: PickerOption;
    lower: string;
    key: string;
  }

  interface SearchItem {
    name: string;
    tone: string | null | undefined;
    isNew: boolean;
  }

  interface SearchResult {
    items: SearchItem[];
    totalMatches: number;
    truncated: boolean;
    alreadyChosen: boolean;
  }

  const EMPTY_SEARCH: SearchResult = {
    items: [],
    totalMatches: 0,
    truncated: false,
    alreadyChosen: false,
  };

  const chosen = $derived(multiple ? (value as string[]) : []);
  const indexedOptions = $derived<IndexedOption[]>(
    options.map((option) => ({
      option,
      lower: lc(option.name),
      key: option.suggested ? spellingKey(option.name) : "",
    })),
  );
  const optionByLower = $derived.by(() => {
    const map = new Map<string, PickerOption>();
    for (const entry of indexedOptions) {
      if (!map.has(entry.lower)) map.set(entry.lower, entry.option);
    }
    return map;
  });
  const taken = $derived(new Set(chosen.map(lc)));
  const takenKeys = $derived(new Set(chosen.map(spellingKey)));

  const toneOf = (name: string) => {
    const option = optionByLower.get(lc(name));
    return (option ? option.tone : toneForNew?.(name)) ?? null;
  };
  const isKnown = (name: string) => optionByLower.has(lc(name));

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

  const casingAnnouncement = $derived.by(() => {
    if (!casing || casingHints.length === 0) return "";
    if (casingHints.length === 1) {
      const style = casing === "title" ? "Title Case" : "Sentence case";
      return `Usually ${style}: ${casingHints[0]!.suggested}`;
    }
    return `${casingHints.length} casing suggestions`;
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

  const search = $derived.by<SearchResult>(() => {
    if (!open) return EMPTY_SEARCH;
    const typed = query.trim();
    const q = lc(typed);
    const key = q ? spellingKey(q) : "";
    const matched: { option: PickerOption; rank: number }[] = [];
    for (const entry of indexedOptions) {
      const { option, lower } = entry;
      const isTaken = option.suggested ? takenKeys.has(entry.key) : taken.has(lower);
      if (isTaken) continue;
      const matches = !q || lower.includes(q) || (Boolean(option.suggested && key) && entry.key.includes(key));
      if (!matches) continue;
      // An exact match leads, then the person's own entries, then suggestions.
      const rank = q && lower === q ? 0 : (option.suggested ? 3 : 1) + (lower.startsWith(q) ? 0 : 1);
      matched.push({ option, rank });
    }
    matched.sort((a, b) => a.rank - b.rank);
    const found: SearchItem[] = matched.slice(0, 40).map(({ option }) => ({ name: option.name, tone: option.tone, isNew: false }));
    const alreadyChosen = multiple && Boolean(typed) && taken.has(q);
    const known = optionByLower.has(q) || taken.has(q);
    const items = typed && !known ? [...found, { name: typed, tone: null, isNew: true }] : found;
    return { items, totalMatches: matched.length, truncated: matched.length > 40, alreadyChosen };
  });
  const items = $derived(search.items);
  const hasOptions = $derived(open && items.length > 0);
  const hasNotice = $derived(open && (search.alreadyChosen || search.truncated));

  $effect(() => {
    if (!open) return;
    if (active >= items.length) active = Math.max(0, items.length - 1);
  });

  $effect(() => {
    if (!open || !items[active]) return;
    document.getElementById(`${uid}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  });

  function updateDropdownPlacement() {
    if (!anchor) return;
    const anchorRect = anchor.getBoundingClientRect();
    const vv = window.visualViewport;
    const viewportTop = vv?.offsetTop ?? 0;
    const viewportBottom = vv ? viewportTop + vv.height : window.innerHeight;

    let floor = viewportBottom;
    for (const el of document.querySelectorAll<HTMLElement>("[data-tabbar], [data-form-actions]")) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 || rect.top <= viewportTop) continue;
      floor = Math.min(floor, rect.top);
    }

    const spaceBelow = floor - VIEWPORT_MARGIN - (anchorRect.bottom + DROPDOWN_GAP);
    const spaceAbove = anchorRect.top - DROPDOWN_GAP - (viewportTop + VIEWPORT_MARGIN);
    const noticeHeight = notice ? Math.max(notice.offsetHeight, notice.getBoundingClientRect().height) + (items.length > 0 ? 4 : 0) : 0;
    const chromeHeight = DROPDOWN_CHROME + noticeHeight;
    const naturalListHeight = items.length === 0 ? 0 : listbox && listbox.scrollHeight > 0 ? listbox.scrollHeight : MAX_LIST_HEIGHT;
    const neededHeight = Math.min(MAX_LIST_HEIGHT, naturalListHeight) + chromeHeight;

    const flipAbove = spaceBelow < neededHeight && spaceAbove > spaceBelow;
    const availableSpace = flipAbove ? spaceAbove : spaceBelow;

    dropdownAbove = flipAbove;
    listMaxHeight = Math.min(MAX_LIST_HEIGHT, Math.max(MIN_LIST_HEIGHT, Math.floor(availableSpace - chromeHeight)));
  }

  $effect(() => {
    if (inlineDropdown || (!hasOptions && !hasNotice)) {
      dropdownAbove = false;
      listMaxHeight = MAX_LIST_HEIGHT;
      return;
    }

    const update = updateDropdownPlacement;
    update();

    const vv = window.visualViewport;
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
    };
  });

  function canonical(name: string) {
    return optionByLower.get(lc(name))?.name ?? name.trim();
  }

  function choose(name: string) {
    const picked = canonical(name);
    if (multiple) {
      if (!taken.has(lc(picked))) value = [...chosen, picked];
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
    if (selected === name) selected = null;
    input.focus();
  }

  const movable = $derived(ordered && chosen.length > 1);
  let chips = $state<HTMLElement[]>([]);
  let selected = $state<string | null>(null);
  let announcement = $state("");
  const place = $derived(selected === null ? -1 : chosen.indexOf(selected));

  function moveTo(name: string, to: number) {
    const from = chosen.indexOf(name);
    if (from < 0 || to < 0 || to >= chosen.length || to === from) return;
    value = move(chosen, from, to);
    announcement = `${name}, ${to + 1} of ${chosen.length}`;
  }

  function select(name: string) {
    selected = selected === name ? null : name;
    announcement = selected ? `${name}, ${chosen.indexOf(name) + 1} of ${chosen.length}. Use the arrow keys, or the Earlier and Later buttons.` : "";
    if (selected) focusNote(name);
  }

  // Safari doesn't focus a button when it's clicked, and the arrow keys need it.
  const focusNote = (name: string) => chips[chosen.indexOf(name)]?.querySelector("button")?.focus({ preventScroll: true });

  function onchipclick(event: MouseEvent, name: string) {
    if (!dragged || !event.detail) select(name);
    else if (selected === name) focusNote(name);
  }

  async function onchipkeydown(event: KeyboardEvent, name: string) {
    if (selected !== name) return;
    const at = chosen.indexOf(name);
    const to = { ArrowLeft: at - 1, ArrowUp: at - 1, ArrowRight: at + 1, ArrowDown: at + 1, Home: 0, End: chosen.length - 1 }[event.key];
    if (event.key === "Escape") {
      event.preventDefault();
      selected = null;
    } else if (to !== undefined) {
      event.preventDefault();
      const button = event.currentTarget as HTMLElement;
      moveTo(name, to);
      // Moving the element can drop focus.
      await tick();
      button.focus();
    }
  }

  const HOLD = 220;
  const SLOP = 5;
  let drag = $state<{ name: string; dx: number; dy: number; spot: DropSpot | null } | null>(null);
  // Positions are measured from the field's corner, so they hold when the page scrolls.
  let field: HTMLElement;
  let anchor = $state<HTMLElement>();
  let press: { name: string; id: number; x: number; y: number; at: { clientX: number; clientY: number }; moved: boolean; boxes: Box[]; hold?: ReturnType<typeof setTimeout> } | null = null;
  // The click that ends a drag or a hold shouldn't also select the note. On touchscreens it can come a moment later.
  let dragged = false;
  let settle: ReturnType<typeof setTimeout>;

  function inField({ clientX, clientY }: { clientX: number; clientY: number }) {
    const { left, top } = field.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  }

  function startDrag() {
    if (!press) return;
    const { left, top } = field.getBoundingClientRect();
    press.boxes = chips.slice(0, chosen.length).map((c) => {
      const b = c.getBoundingClientRect();
      return { left: b.left - left, right: b.right - left, top: b.top - top, bottom: b.bottom - top };
    });
    drag = { name: press.name, dx: 0, dy: 0, spot: null };
    dragged = true;
    open = false;
  }

  function endPress() {
    clearTimeout(press?.hold);
    press = null;
    drag = null;
    clearTimeout(settle);
    settle = setTimeout(() => (dragged = false), 400);
  }

  function onpointerdown(event: PointerEvent, name: string) {
    if (event.button !== 0 || event.ctrlKey || press) return;
    dragged = false;
    const { clientX, clientY } = event;
    press = { name, id: event.pointerId, ...inField(event), at: { clientX, clientY }, moved: false, boxes: [] };
    // A finger has to hold first, so swiping over the notes still scrolls the page.
    if (event.pointerType === "touch") press.hold = setTimeout(startDrag, HOLD);
  }

  function onpointermove(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    // The button was let go where this page couldn't see it.
    if (event.pointerType === "mouse" && event.buttons === 0) return endPress();
    press.at = { clientX: event.clientX, clientY: event.clientY };
    follow(event.pointerType === "touch");
  }

  function follow(touch = false) {
    if (!press) return;
    const { x, y } = inField(press.at);
    const dx = x - press.x;
    const dy = y - press.y;
    if (!press.moved) {
      if (Math.hypot(dx, dy) <= SLOP) return;
      if (!drag && touch) return endPress();
      if (!drag) startDrag();
      press.moved = true;
      selected = null;
    }
    if (!drag) return;
    const from = chosen.indexOf(drag.name);
    const spot = dropSpot(press.boxes, x, y);
    drag = { ...drag, dx, dy, spot: spot && spot.index !== from && spot.index !== from + 1 ? spot : null };
  }

  function onpointerup(event: PointerEvent) {
    if (press && event.pointerId !== press.id) return;
    if (drag?.spot) {
      const { index } = drag.spot;
      moveTo(drag.name, index > chosen.indexOf(drag.name) ? index - 1 : index);
    } else if (drag && !press?.moved) {
      select(drag.name);
    }
    endPress();
  }

  /** Stops the page scrolling under a dragged note. Svelte's own touch listeners are passive and can't. */
  const holdStill: Attachment<HTMLElement> = (node) => {
    const stop = (event: Event) => {
      if (drag) event.preventDefault();
    };
    node.addEventListener("touchmove", stop, { passive: false });
    node.addEventListener("contextmenu", stop);
    return () => {
      clearTimeout(press?.hold);
      node.removeEventListener("touchmove", stop);
      node.removeEventListener("contextmenu", stop);
    };
  };

  function commitTyped() {
    const typed = query.trim();
    if (multiple) {
      if (typed) choose(typed);
    } else {
      value = typed ? canonical(typed) : null;
      query = (value as string | null) ?? "";
    }
  }

  function openList() {
    if (open) return;
    escaped = false;
    open = true;
    active = 0;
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

<svelte:window
  {onpointermove}
  {onpointerup}
  onpointercancel={endPress}
  onscrollcapture={() => drag && follow()}
  onkeydowncapture={(e) => {
    if (!drag || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(press?.hold);
    press = drag = null;
  }}
/>

<div class="grid grid-cols-[minmax(0,1fr)] gap-[0.35rem]">
  <div class="flex flex-wrap items-baseline justify-between gap-x-2">
    <label class="stack" for={`${uid}-input`}>{label}</label>
    {#if required}<span id={`${uid}-req`} class="text-label text-muted">Required</span>{/if}
    {#if movable}<span id={`${uid}-move`} class="font-ui text-label text-muted">Drag or select a note to move it</span>{/if}
  </div>
  <div bind:this={anchor} class="relative grid grid-cols-[minmax(0,1fr)] gap-[0.35rem]">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
        bind:this={field}
      {@attach holdStill}
      class={`field flex h-auto cursor-text flex-wrap items-center gap-[0.3rem] py-[0.35rem] pr-2 ${multiple ? "pl-2 pointer-coarse:py-1" : "pl-[0.85rem] pointer-coarse:py-0"} ${invalid ? "border-danger has-[input:focus]:outline-danger" : "has-[input:focus]:outline-accent"} has-[input:focus]:outline-2 has-[input:focus]:-outline-offset-1`}
      onclick={(e) => {
        if (e.target === e.currentTarget) {
          input?.focus();
          openList();
        }
      }}
    >
      {#if multiple}
        {#each chosen as name, i (name)}
          {const tone = $derived(colored ? toneOf(name) : null)}
          {const held = $derived(drag?.name === name)}
          <span
            bind:this={chips[i]}
            class={`${tone ? `chip tone-${tone}` : "chip chip-plain bg-surface"} relative ${held ? "z-10 shadow-float" : ""} ${selected === name ? "outline-2 outline-offset-1 outline-ink has-[[aria-pressed]:focus-visible]:outline-accent" : ""}`}
            style:transform={held ? `translate(${drag!.dx}px, ${drag!.dy}px)` : undefined}
          >
            {#if drag?.spot?.beside === i}
              <span data-drop class={`pointer-events-none absolute -inset-y-0.5 z-20 w-0.5 rounded-full bg-accent ${drag.spot.side === "before" ? "-left-[0.21rem]" : "-right-[0.21rem]"}`}></span>
            {/if}
            {#if movable}
              <button
                type="button"
                class={`hit-inline -my-1 inline-flex min-w-6 touch-manipulation items-center rounded border-0 bg-transparent p-0 font-ui text-inherit select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-pressed:outline-0 pointer-coarse:-my-1.5 pointer-coarse:min-w-8 ${held ? "cursor-grabbing" : "cursor-grab"}`}
                aria-pressed={selected === name}
                aria-describedby={`${uid}-move`}
                onclick={(e) => onchipclick(e, name)}
                onpointerdown={(e) => onpointerdown(e, name)}
                onkeydown={(e) => onchipkeydown(e, name)}>{name}</button>
            {:else}
              {name}
            {/if}
            <button type="button" class="hit-icon -my-1 inline-flex cursor-pointer items-center justify-center border-0 bg-transparent px-[0.1rem] py-0 leading-none opacity-70 text-base text-inherit focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:-my-1.5 pointer-coarse:-mr-1.5" aria-label={`Remove ${name}`} onclick={() => remove(name)}><Icon name="x" size={14} /></button>
          </span>
        {/each}
      {/if}
      <input
        bind:this={input}
        id={`${uid}-input`}
        role="combobox"
        aria-expanded={hasOptions}
        aria-controls={hasOptions ? `${uid}-list` : undefined}
        aria-activedescendant={hasOptions && items[active] ? `${uid}-opt-${active}` : undefined}
        aria-autocomplete="list"
        aria-required={required ? "true" : undefined}
        aria-invalid={invalid ? "true" : undefined}
        aria-describedby={[required ? `${uid}-req` : null, describedBy, hasNotice ? `${uid}-notice` : null].filter(Boolean).join(" ") || undefined}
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
          if (openOnFocus) open = true;
          active = 0;
          selected = null;
        }}
        onclick={openList}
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
          class="hit-icon inline-flex cursor-pointer items-center justify-center border-0 bg-transparent px-[0.1rem] py-0 leading-none opacity-70 text-muted"
          aria-label={`Clear ${label}`}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => {
            query = "";
            value = null;
            escaped = false;
            open = true;
            active = 0;
            input.focus();
          }}>
          <Icon name="x" />
        </button>
      {/if}
    </div>
    {#if casingHints.length}
      <div class="grid gap-1 font-ui text-label text-muted">
        {#each casingHints as hint (hint.name)}
          <p class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Usually {casing === "title" ? "Title Case" : "Sentence case"}: <strong class="font-medium text-ink">{hint.suggested}</strong>
            </span>
            <button
              type="button"
              class="hit-inline inline-flex cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-label font-semibold text-accent underline underline-offset-2 pointer-coarse:px-1"
              onmousedown={(e) => e.preventDefault()}
              onclick={() => applySuggestion(hint.name, hint.suggested, hint.committed)}
            >
              Use “{hint.suggested}”
            </button>
          </p>
        {/each}
      </div>
    {/if}
  {#if hasOptions || hasNotice}
    <div
      data-placement={inlineDropdown ? undefined : dropdownAbove ? "top" : "bottom"}
      class={[
        inlineDropdown
          ? "mt-1"
          : `absolute right-0 left-0 z-30 ${dropdownAbove ? "bottom-full mb-1" : "top-full mt-1"}`,
        "rounded-md border border-line bg-surface p-[0.3rem] font-ui shadow-float",
      ]}
    >
      {#if items.length > 0}
        <ul
          bind:this={listbox}
          class={["m-0 list-none overflow-y-auto p-0", inlineDropdown ? "max-h-44" : "max-h-64"]}
          style:max-height={inlineDropdown ? undefined : `${listMaxHeight}px`}
          id={`${uid}-list`}
          role="listbox"
          aria-label={label}
        >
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
        </ul>
      {/if}
      {#if search.alreadyChosen || search.truncated}
        <div bind:this={notice} id={`${uid}-notice`} role="status" aria-live="polite" class={items.length > 0 ? "mt-1 border-t border-line" : undefined}>
          {#if search.alreadyChosen}
            <p class="m-0 px-[0.6rem] py-[0.45rem] text-label text-muted">Already added</p>
          {/if}
          {#if search.truncated}
            <p class="m-0 px-[0.6rem] pt-1.5 pb-1 text-label text-muted">
              Showing 40 of {search.totalMatches} — type to filter
            </p>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  </div>
  {#if movable && selected !== null && place >= 0}
    <div role="group" aria-label={`Move ${selected}`} class="flex items-center gap-2 font-ui text-label text-muted">
      <span class="mr-auto tabular-nums">{place + 1} of {chosen.length}</span>
      <button type="button" class="btn btn-quiet btn-small shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-60" aria-disabled={place === 0} onclick={() => moveTo(selected!, place - 1)}>
        <Icon name="caret-left" size={14} />Earlier
      </button>
      <button type="button" class="btn btn-quiet btn-small shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-60" aria-disabled={place === chosen.length - 1} onclick={() => moveTo(selected!, place + 1)}>
        Later<Icon name="caret-right" size={14} />
      </button>
    </div>
  {/if}
  {#if ordered}<p class="sr-only" role="status">{announcement}</p>{/if}
  {#if casing}<LiveStatus message={casingAnnouncement} visibility="sr-only" debounce={250} />{/if}
</div>
