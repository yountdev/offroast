export const MAX_TAG_ROWS = 2;
const WIDTH_EPSILON_PX = 0.05;

function findOverflowIndex(widths: readonly number[], containerWidth: number, gap: number, maxRows: number): number {
  if (widths.length === 0) return -1;
  let rows = 1;
  let lineWidth = widths[0];
  for (let i = 1; i < widths.length; i++) {
    const width = widths[i];
    if (lineWidth > 0 && lineWidth + gap + width > containerWidth + WIDTH_EPSILON_PX) {
      rows += 1;
      if (rows > maxRows) return i;
      lineWidth = width;
    } else {
      lineWidth = lineWidth === 0 ? width : lineWidth + gap + width;
    }
  }
  return -1;
}

function computeCollapsedVisibility(
  itemWidths: readonly number[],
  toggleWidth: number,
  containerWidth: number,
  gap: number,
  maxRows: number,
  overflowAt: number,
): { hidden: boolean[]; hiddenCount: number } {
  let visibleCount = overflowAt;

  while (
    visibleCount > 0 &&
    findOverflowIndex([...itemWidths.slice(0, visibleCount), toggleWidth], containerWidth, gap, maxRows) !== -1
  ) {
    visibleCount -= 1;
  }

  const hidden = itemWidths.map((_, i) => i >= visibleCount);

  // Backing off a wide chip can leave room for a narrower later one beside the toggle.
  for (let i = visibleCount; i < itemWidths.length && visibleCount < itemWidths.length - 1; i++) {
    hidden[i] = false;
    const shownWidths: number[] = [];
    for (let j = 0; j < itemWidths.length; j++) {
      if (!hidden[j]) shownWidths.push(itemWidths[j]);
    }
    shownWidths.push(toggleWidth);
    if (findOverflowIndex(shownWidths, containerWidth, gap, maxRows) === -1) {
      visibleCount += 1;
    } else {
      hidden[i] = true;
    }
  }

  return { hidden, hiddenCount: itemWidths.length - visibleCount };
}

function readColumnGap(list: HTMLElement): number {
  const style = getComputedStyle(list);
  const parsed = Number.parseFloat(style.columnGap || style.gap);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getTagItems(list: HTMLElement): HTMLElement[] {
  return Array.from(list.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-tag-item"),
  );
}

function createToggle(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.tagToggle = "";
  button.className = "chip chip-toggle";
  return button;
}

interface CellRecord {
  cell: HTMLElement;
  expanded: boolean;
  list: HTMLElement | null;
  items: HTMLElement[];
  toggle: HTMLButtonElement | null;
  hadFocus: boolean;
  zeroWidth: boolean;
  listWidth: number;
  gap: number;
  itemWidths: number[];
  overflowAt: number;
  toggleWidth: number;
  overflow: boolean;
}

function clampTagCells(targets: readonly { cell: HTMLElement; expanded: boolean }[], maxRows: number): CellRecord[] {
  // Phase 0: Collect DOM references and active focus state without layout reads or writes.
  const records: CellRecord[] = targets.map(({ cell, expanded }) => {
    const list = cell.matches("[data-tag-list]") ? cell : cell.querySelector<HTMLElement>("[data-tag-list]");
    if (!list) {
      return {
        cell,
        expanded,
        list: null,
        items: [],
        toggle: null,
        hadFocus: false,
        zeroWidth: false,
        listWidth: 0,
        gap: 0,
        itemWidths: [],
        overflowAt: -1,
        toggleWidth: 0,
        overflow: false,
      };
    }
    const items = getTagItems(list);
    const toggle = list.querySelector<HTMLButtonElement>(":scope > [data-tag-toggle]");
    return {
      cell,
      expanded,
      list,
      items,
      toggle,
      hadFocus: toggle !== null && document.activeElement === toggle,
      zeroWidth: false,
      listWidth: 0,
      gap: 0,
      itemWidths: [],
      overflowAt: -1,
      toggleWidth: 0,
      overflow: false,
    };
  });

  // Phase 1 (Write): Unhide items and hide existing toggles only when state differs.
  for (const record of records) {
    if (!record.list) continue;
    for (const item of record.items) {
      if (item.hidden) item.hidden = false;
    }
    if (record.toggle && !record.toggle.hidden) {
      record.toggle.hidden = true;
    }
  }

  // Phase 2 (Read): Measure container widths, column gaps, and item widths in one batched pass.
  const collapsedOverflow: CellRecord[] = [];
  for (const record of records) {
    if (!record.list) continue;
    const cellWidth = record.cell.clientWidth;
    const listWidth = record.list.clientWidth;
    if (cellWidth === 0 || listWidth === 0) {
      record.zeroWidth = true;
      continue;
    }
    record.listWidth = listWidth;
    record.gap = readColumnGap(record.list);
    record.itemWidths = record.items.map((item) => item.getBoundingClientRect().width);
    record.overflowAt = findOverflowIndex(record.itemWidths, listWidth, record.gap, maxRows);
    if (record.overflowAt !== -1) {
      record.overflow = true;
      if (!record.expanded) collapsedOverflow.push(record);
    }
  }

  // Phase 3 (Write): Insert or unhide toggles for overflowing collapsed cells using max hidden-count digits.
  for (const record of collapsedOverflow) {
    if (!record.toggle) {
      record.toggle = createToggle();
      record.list!.appendChild(record.toggle);
    }
    const maxCountText = `+${record.items.length}`;
    if (record.toggle.textContent !== maxCountText) record.toggle.textContent = maxCountText;
    if (record.toggle.hidden) record.toggle.hidden = false;
  }

  // Phase 4 (Read): Measure toggle widths in one batched pass.
  for (const record of collapsedOverflow) {
    record.toggleWidth = record.toggle!.getBoundingClientRect().width;
  }

  // Phase 5 (Write): Compute final visibility in JS and commit DOM mutations.
  const focusTargets: HTMLButtonElement[] = [];
  for (const record of records) {
    const { cell, list, items, expanded } = record;
    if (!list) {
      cell.dataset.tagReady = "true";
      cell.dataset.tagOverflow = "false";
      continue;
    }

    if (record.zeroWidth) {
      record.toggle?.remove();
      delete cell.dataset.tagReady;
      delete cell.dataset.tagOverflow;
      continue;
    }

    if (!record.overflow) {
      record.toggle?.remove();
      cell.dataset.tagOverflow = "false";
      cell.dataset.tagReady = "true";
      continue;
    }

    let toggle = record.toggle;
    if (!toggle) {
      toggle = createToggle();
      list.appendChild(toggle);
      record.toggle = toggle;
    }

    cell.dataset.tagOverflow = "true";

    if (expanded) {
      if (toggle.hidden) toggle.hidden = false;
      toggle.textContent = "Less";
      toggle.setAttribute("aria-expanded", "true");
      toggle.setAttribute("aria-label", "Less, collapse row tags");
      toggle.title = "Collapse row tags";
      cell.dataset.tagReady = "true";
      if (record.hadFocus) focusTargets.push(toggle);
      continue;
    }

    const { hidden, hiddenCount } = computeCollapsedVisibility(
      record.itemWidths,
      record.toggleWidth,
      record.listWidth,
      record.gap,
      maxRows,
      record.overflowAt,
    );

    for (let i = 0; i < items.length; i++) {
      if (items[i].hidden !== hidden[i]) items[i].hidden = hidden[i];
    }

    const singular = cell.dataset.tagSingular || "tag";
    const plural = cell.dataset.tagPlural || "tags";
    const noun = hiddenCount === 1 ? singular : plural;
    const label = `Show ${hiddenCount} more ${noun}`;

    const text = `+${hiddenCount}`;
    if (toggle.textContent !== text) toggle.textContent = text;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    cell.dataset.tagReady = "true";

    if (record.hadFocus) focusTargets.push(toggle);
  }

  for (const toggle of focusTargets) {
    toggle.focus({ preventScroll: true });
  }

  return records;
}

function isDesktopTableRow(row: HTMLElement): boolean {
  const display = getComputedStyle(row).display;
  if (display !== "" && display !== "table-row") return false;
  const table = row.closest<HTMLElement>("[data-bag-table]");
  if (table) {
    if (getComputedStyle(table).display === "none") return false;
    const container = table.parentElement;
    if (container && getComputedStyle(container).display === "none") return false;
  }
  return true;
}

function resetRowTags(row: HTMLElement): void {
  delete row.dataset.rowExpanded;
  for (const cell of row.querySelectorAll<HTMLElement>("[data-tag-clamp]")) {
    const list = cell.matches("[data-tag-list]") ? cell : cell.querySelector<HTMLElement>("[data-tag-list]");
    if (list) {
      for (const item of getTagItems(list)) {
        if (item.hidden) item.hidden = false;
      }
      list.querySelector<HTMLButtonElement>(":scope > [data-tag-toggle]")?.remove();
    }
    delete cell.dataset.tagReady;
    delete cell.dataset.tagOverflow;
  }
}

function syncBagRows(rows: Iterable<HTMLElement>, maxRows = MAX_TAG_ROWS): void {
  const rowList = Array.from(rows);
  if (rowList.length === 0) return;

  const targets: { cell: HTMLElement; expanded: boolean }[] = [];
  const rowRanges: { row: HTMLElement; expanded: boolean; start: number; end: number }[] = [];

  for (const row of rowList) {
    if (!isDesktopTableRow(row)) {
      resetRowTags(row);
      continue;
    }
    const expanded = row.dataset.rowExpanded === "true";
    const start = targets.length;
    for (const cell of row.querySelectorAll<HTMLElement>("[data-tag-clamp]")) {
      targets.push({ cell, expanded });
    }
    rowRanges.push({ row, expanded, start, end: targets.length });
  }

  if (targets.length === 0) return;

  const records = clampTagCells(targets, maxRows);

  for (const { row, expanded, start, end } of rowRanges) {
    if (!expanded) continue;
    let anyOverflow = false;
    for (let i = start; i < end; i++) {
      if (records[i].overflow) {
        anyOverflow = true;
        break;
      }
    }
    if (!anyOverflow) {
      delete row.dataset.rowExpanded;
    }
  }
}

export function syncBagRow(row: HTMLElement, maxRows = MAX_TAG_ROWS): void {
  syncBagRows([row], maxRows);
}

export function initBagRowTags(root: ParentNode = document, maxRows = MAX_TAG_ROWS): () => void {
  const tables = [...root.querySelectorAll<HTMLElement>("[data-bag-table]")];
  if (tables.length === 0) return () => {};

  const rows = tables.flatMap((table) => [...table.querySelectorAll<HTMLElement>("tbody tr[data-bag-row]")]);
  const visible = new Set<HTMLElement>();
  const observer =
    rows.length <= 12 || typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver(
          (entries) => {
            const entered: HTMLElement[] = [];
            for (const entry of entries) {
              const row = entry.target as HTMLElement;
              if (entry.isIntersecting) {
                visible.add(row);
                entered.push(row);
              } else {
                visible.delete(row);
              }
            }
            if (entered.length > 0) syncBagRows(entered, maxRows);
          },
          { rootMargin: "400px 0px" },
        );
  for (const row of rows) observer?.observe(row);

  const syncAll = () => {
    syncBagRows(observer ? visible : rows, maxRows);
  };

  let rafId = 0;
  const scheduleSync = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      syncAll();
    });
  };

  const onClick = (event: Event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>("[data-tag-toggle]");
    if (!button) return;
    const row = button.closest<HTMLElement>("tr[data-bag-row]");
    if (!row || !isDesktopTableRow(row)) return;
    if (row.dataset.rowExpanded === "true") {
      delete row.dataset.rowExpanded;
    } else {
      row.dataset.rowExpanded = "true";
    }
    syncBagRow(row, maxRows);
  };

  for (const table of tables) {
    table.addEventListener("click", onClick);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    const lastWidths = new WeakMap<Element, number>();
    resizeObserver = new ResizeObserver((entries) => {
      let widthChanged = false;
      for (const entry of entries) {
        const width = Math.round(entry.contentRect.width);
        const previous = lastWidths.get(entry.target);
        if (previous !== width) {
          lastWidths.set(entry.target, width);
          if (previous !== undefined) widthChanged = true;
        }
      }
      if (widthChanged) scheduleSync();
    });
    for (const table of tables) resizeObserver.observe(table);
  }

  let active = true;
  if (document.fonts?.status === "loading")
    document.fonts.ready.then(() => {
      if (active) syncAll();
    });

  syncAll();

  return () => {
    active = false;
    if (rafId) cancelAnimationFrame(rafId);
    for (const table of tables) table.removeEventListener("click", onClick);
    observer?.disconnect();
    resizeObserver?.disconnect();
  };
}
