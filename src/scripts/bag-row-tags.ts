export const MAX_TAG_ROWS = 2;
export const ROW_TOLERANCE_PX = 4;

function firstOverflowIndex(elements: HTMLElement[], maxRows: number): number {
  if (elements.length === 0) return -1;
  let rows = 1;
  let rowTop = elements[0].offsetTop;
  for (let i = 1; i < elements.length; i++) {
    const top = elements[i].offsetTop;
    if (top - rowTop > ROW_TOLERANCE_PX) {
      rows += 1;
      rowTop = top;
      if (rows > maxRows) return i;
    }
  }
  return -1;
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

export function clampTagCell(cell: HTMLElement, expanded: boolean, maxRows = MAX_TAG_ROWS): boolean {
  const list = cell.matches("[data-tag-list]") ? cell : cell.querySelector<HTMLElement>("[data-tag-list]");
  if (!list) {
    cell.dataset.tagReady = "true";
    cell.dataset.tagOverflow = "false";
    return false;
  }

  const items = getTagItems(list);
  let toggle = list.querySelector<HTMLButtonElement>(":scope > [data-tag-toggle]");

  if (cell.clientWidth === 0 || list.clientWidth === 0) {
    for (const item of items) item.hidden = false;
    toggle?.remove();
    delete cell.dataset.tagReady;
    delete cell.dataset.tagOverflow;
    return false;
  }

  const hadFocus = toggle !== null && document.activeElement === toggle;

  for (const item of items) item.hidden = false;
  if (toggle) toggle.hidden = true;

  const overflowAt = firstOverflowIndex(items, maxRows);
  if (overflowAt === -1) {
    toggle?.remove();
    cell.dataset.tagOverflow = "false";
    cell.dataset.tagReady = "true";
    return false;
  }

  if (!toggle) {
    toggle = createToggle();
    list.appendChild(toggle);
  }

  cell.dataset.tagOverflow = "true";

  if (expanded) {
    toggle.hidden = false;
    toggle.textContent = "Less";
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "Show fewer tags in this row");
    toggle.title = "Collapse row tags";
    cell.dataset.tagReady = "true";
    if (hadFocus) toggle.focus({ preventScroll: true });
    return true;
  }

  let visibleCount = overflowAt;
  for (let i = visibleCount; i < items.length; i++) {
    items[i].hidden = true;
  }

  toggle.hidden = false;
  toggle.textContent = `+${items.length - visibleCount}`;

  while (visibleCount > 0 && firstOverflowIndex([...items.slice(0, visibleCount), toggle], maxRows) !== -1) {
    visibleCount -= 1;
    items[visibleCount].hidden = true;
    toggle.textContent = `+${items.length - visibleCount}`;
  }

  // Backing off a wide chip can leave room for a narrower later one beside the toggle.
  for (let i = visibleCount; i < items.length && visibleCount < items.length - 1; i++) {
    items[i].hidden = false;
    toggle.textContent = `+${items.length - visibleCount - 1}`;
    const shown = [...items.filter((item) => !item.hidden), toggle];
    if (firstOverflowIndex(shown, maxRows) === -1) {
      visibleCount += 1;
    } else {
      items[i].hidden = true;
      toggle.textContent = `+${items.length - visibleCount}`;
    }
  }

  const hiddenCount = items.length - visibleCount;
  const singular = cell.dataset.tagSingular || "tag";
  const plural = cell.dataset.tagPlural || "tags";
  const noun = hiddenCount === 1 ? singular : plural;
  const label = `Show ${hiddenCount} more ${noun}`;

  toggle.textContent = `+${hiddenCount}`;
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
  cell.dataset.tagReady = "true";

  if (hadFocus) toggle.focus({ preventScroll: true });
  return true;
}

export function syncBagRow(row: HTMLElement, maxRows = MAX_TAG_ROWS): void {
  const expanded = row.dataset.rowExpanded === "true";
  const cells = row.querySelectorAll<HTMLElement>("[data-tag-clamp]");
  let anyOverflow = false;
  for (const cell of cells) {
    if (clampTagCell(cell, expanded, maxRows)) anyOverflow = true;
  }
  if (!anyOverflow && expanded) {
    delete row.dataset.rowExpanded;
  }
}

export function initBagRowTags(root: ParentNode = document, maxRows = MAX_TAG_ROWS): () => void {
  const tables = [...root.querySelectorAll<HTMLElement>("[data-bag-table]")];
  if (tables.length === 0) return () => {};

  const rows = tables.flatMap((table) => [...table.querySelectorAll<HTMLElement>("tbody tr[data-bag-row]")]);
  const visible = new Set<HTMLElement>();
  const observer = rows.length <= 12 || typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const row = entry.target as HTMLElement;
      if (entry.isIntersecting) {
        visible.add(row);
        syncBagRow(row, maxRows);
      } else {
        visible.delete(row);
      }
    }
  }, { rootMargin: "400px 0px" });
  for (const row of rows) observer?.observe(row);

  const syncAll = () => {
    for (const row of observer ? visible : rows) syncBagRow(row, maxRows);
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
    if (!row) return;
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
        if (lastWidths.get(entry.target) !== width) {
          lastWidths.set(entry.target, width);
          widthChanged = true;
        }
      }
      if (widthChanged) scheduleSync();
    });
    for (const table of tables) resizeObserver.observe(table);
  }

  let mutationObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined" && document.documentElement) {
    mutationObserver = new MutationObserver(() => syncAll());
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-hide-rest"],
    });
  }

  let active = true;
  document.fonts?.ready?.then(() => {
    if (active) syncAll();
  });

  syncAll();

  return () => {
    active = false;
    if (rafId) cancelAnimationFrame(rafId);
    for (const table of tables) table.removeEventListener("click", onClick);
    observer?.disconnect();
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
  };
}
