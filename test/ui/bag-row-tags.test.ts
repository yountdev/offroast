import { afterEach, describe, expect, it, vi } from "vitest";
import { initBagRowTags, syncBagRow } from "../../src/scripts/bag-row-tags";

interface ChipSpec {
  name: string;
  width: number;
}

interface LayoutHooks {
  onRead?: () => void;
  onWrite?: () => void;
}

/**
 * Simulates flex-wrap layout on a tag list so `offsetTop`, `getBoundingClientRect`,
 * and `columnGap` reflect real wrapping inside happy-dom (which does not run a CSS layout engine).
 */
function attachWrapLayout(
  cell: HTMLElement,
  containerWidth: number,
  chipWidths: Map<HTMLElement, number>,
  toggleWidth: number | ((text: string) => number) = 34,
  hooks?: LayoutHooks,
) {
  const list = cell.querySelector<HTMLElement>("[data-tag-list]")!;
  Object.defineProperty(cell, "clientWidth", {
    configurable: true,
    get: () => {
      hooks?.onRead?.();
      return containerWidth;
    },
  });
  Object.defineProperty(list, "clientWidth", {
    configurable: true,
    get: () => {
      hooks?.onRead?.();
      return containerWidth;
    },
  });

  const gap = 5;
  const rowHeight = 28;
  list.style.columnGap = `${gap}px`;

  const resolveToggleWidth = (el: HTMLElement): number =>
    typeof toggleWidth === "function" ? toggleWidth(el.textContent ?? "") : toggleWidth;

  const getWidth = (el: HTMLElement): number => {
    if (el.hidden) return 0;
    return el.hasAttribute("data-tag-toggle") ? resolveToggleWidth(el) : (chipWidths.get(el) ?? 60);
  };

  const computeTop = (target: HTMLElement): number => {
    let x = 0;
    let row = 0;
    for (const child of Array.from(list.children)) {
      if (!(child instanceof HTMLElement) || child.hidden) continue;
      const w = child.hasAttribute("data-tag-toggle") ? resolveToggleWidth(child) : (chipWidths.get(child) ?? 60);
      if (x > 0 && x + gap + w > containerWidth) {
        row += 1;
        x = w;
      } else {
        x = x === 0 ? w : x + gap + w;
      }
      if (child === target) return row * rowHeight;
    }
    return 0;
  };

  const defineMetrics = (el: HTMLElement) => {
    Object.defineProperty(el, "offsetTop", {
      configurable: true,
      get: () => {
        hooks?.onRead?.();
        return computeTop(el);
      },
    });
    el.getBoundingClientRect = () => {
      hooks?.onRead?.();
      const width = getWidth(el);
      const top = computeTop(el);
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: width,
        bottom: top + rowHeight,
        width,
        height: el.hidden ? 0 : rowHeight,
        toJSON: () => ({}),
      };
    };
    if (hooks?.onWrite) {
      const hiddenDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidden");
      if (hiddenDesc?.get && hiddenDesc.set) {
        Object.defineProperty(el, "hidden", {
          configurable: true,
          get() {
            return hiddenDesc.get!.call(this);
          },
          set(value: boolean) {
            hooks.onWrite!();
            hiddenDesc.set!.call(this, value);
          },
        });
      }
      const textDesc = Object.getOwnPropertyDescriptor(Node.prototype, "textContent");
      if (textDesc?.get && textDesc.set) {
        Object.defineProperty(el, "textContent", {
          configurable: true,
          get() {
            return textDesc.get!.call(this);
          },
          set(value: string | null) {
            hooks.onWrite!();
            textDesc.set!.call(this, value);
          },
        });
      }
    }
  };

  for (const child of Array.from(list.children)) {
    if (child instanceof HTMLElement) defineMetrics(child);
  }

  const origAppendChild = list.appendChild.bind(list);
  list.appendChild = <T extends Node>(node: T): T => {
    hooks?.onWrite?.();
    const res = origAppendChild(node);
    if (node instanceof HTMLElement) defineMetrics(node);
    return res;
  };
}

function buildCell(
  chips: ChipSpec[],
  opts: {
    width: number;
    singular: string;
    plural: string;
    toggleWidth?: number | ((text: string) => number);
    hooks?: LayoutHooks;
  },
): HTMLElement {
  const cell = document.createElement("div");
  cell.dataset.tagClamp = "";
  cell.dataset.tagSingular = opts.singular;
  cell.dataset.tagPlural = opts.plural;

  const list = document.createElement("span");
  list.className = "chips";
  list.dataset.tagList = "";
  const widths = new Map<HTMLElement, number>();
  for (const spec of chips) {
    const a = document.createElement("a");
    a.className = "chip chip-plain";
    a.dataset.tagItem = "";
    a.textContent = spec.name;
    widths.set(a, spec.width);
    list.appendChild(a);
  }
  cell.appendChild(list);
  attachWrapLayout(cell, opts.width, widths, opts.toggleWidth, opts.hooks);
  return cell;
}

function buildTableRow(cells: HTMLElement[]): { table: HTMLTableElement; row: HTMLTableRowElement } {
  const table = document.createElement("table");
  table.dataset.bagTable = "";
  const tbody = document.createElement("tbody");
  const row = document.createElement("tr");
  row.dataset.bagRow = "";
  for (const cell of cells) {
    const td = document.createElement("td");
    td.appendChild(cell);
    row.appendChild(td);
  }
  tbody.appendChild(row);
  table.appendChild(tbody);
  document.body.appendChild(table);
  return { table, row };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bag-row-tags", () => {
  it("recalculates overflow when the font finishes loading", async () => {
    const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
    const ready = Promise.resolve();
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });
    const cell = buildCell(
      ["A", "B", "C"].map((name) => ({ name, width: 40 })),
      { width: 144, singular: "note", plural: "notes" },
    );
    buildTableRow([cell]);
    const stop = initBagRowTags();
    try {
      expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
      const items = Array.from(cell.querySelectorAll<HTMLElement>("[data-tag-item]"));
      attachWrapLayout(cell, 144, new Map(items.map((item) => [item, 100])));
      await ready;
      expect(cell.querySelector("[data-tag-toggle]")?.textContent).toBe("+1");
    } finally {
      stop();
      if (fonts) Object.defineProperty(document, "fonts", fonts);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("measures long tables as rows approach the viewport and disconnects on navigation", () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let intersect!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof intersect) {
          intersect = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const cell = buildCell([{ name: "Washed", width: 80 }], { width: 144, singular: "process", plural: "processes" });
    const { row } = buildTableRow([cell]);
    for (let i = 0; i < 20; i++) row.parentElement!.appendChild(row.cloneNode(true));

    const stop = initBagRowTags();
    expect(observe).toHaveBeenCalledTimes(21);
    expect(cell.dataset.tagReady).toBeUndefined();
    intersect([{ target: row, isIntersecting: true }]);
    expect(cell.dataset.tagReady).toBe("true");
    expect(document.querySelectorAll("[data-tag-ready]")).toHaveLength(1);
    stop();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("leaves cells that fit within 2 rows untouched", () => {
    const cell = buildCell(
      [
        { name: "Washed", width: 80 },
        { name: "Thermal Shock", width: 100 },
      ],
      { width: 144, singular: "process", plural: "processes" },
    );
    const { row } = buildTableRow([cell]);

    syncBagRow(row);
    expect(cell.dataset.tagOverflow).toBe("false");
    expect(cell.dataset.tagReady).toBe("true");
    expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
    expect([...cell.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
  });

  it("clamps overflowing tags to 2 rows and backs off a row-2 chip when +N would wrap to row 3", () => {
    // 144px wide: each 100px chip takes its own row (rows 1, 2, 3, 4).
    // On row 2, 100 + 5 + 34 = 139 <= 144, so "+2" fits beside chip 2.
    const fitsCell = buildCell(
      [
        { name: "SL28", width: 100 },
        { name: "SL34", width: 100 },
        { name: "Ruiru 11", width: 100 },
        { name: "Batian", width: 100 },
      ],
      { width: 144, singular: "variety", plural: "varieties", toggleWidth: 34 },
    );
    const { row: fitsRow } = buildTableRow([fitsCell]);

    syncBagRow(fitsRow);
    expect(fitsCell.dataset.tagOverflow).toBe("true");
    const fitsToggle = fitsCell.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    expect(fitsToggle.textContent).toBe("+2");
    expect(fitsToggle.getAttribute("aria-label")).toBe("Show 2 more varieties");
    expect(fitsToggle.getAttribute("aria-expanded")).toBe("false");
    expect([...fitsCell.querySelectorAll<HTMLElement>("[data-tag-item]")].map((el) => el.hidden)).toEqual([
      false,
      false,
      true,
      true,
    ]);

    // Now row 2 has a 120px chip: 120 + 5 + 34 = 159 > 144, so "+1" would wrap to row 3.
    // Algorithm must hide chip 2 too so "+2" sits on row 2.
    const wrapsCell = buildCell(
      [
        { name: "Peach", width: 120 },
        { name: "Jasmine", width: 120 },
        { name: "Blood Orange", width: 120 },
      ],
      { width: 144, singular: "tasting note", plural: "tasting notes", toggleWidth: 34 },
    );
    const { row: wrapsRow } = buildTableRow([wrapsCell]);

    syncBagRow(wrapsRow);
    expect(wrapsCell.dataset.tagOverflow).toBe("true");
    const wrapsToggle = wrapsCell.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    expect(wrapsToggle.textContent).toBe("+2");
    expect(wrapsToggle.getAttribute("aria-label")).toBe("Show 2 more tasting notes");
    expect([...wrapsCell.querySelectorAll<HTMLElement>("[data-tag-item]")].map((el) => el.hidden)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("fills row 2 with a narrower later chip when the wrapping chip is too wide for the toggle", () => {
    // 155px wide: "Georgia fuzzy" fills row 1, "Osmanthus oolong" wraps to row 2 but
    // 130 + 5 + 35 > 155, so it is hidden; "Tamarind" (70) fits beside "+1" instead.
    const cell = buildCell(
      [
        { name: "Georgia fuzzy", width: 99 },
        { name: "Osmanthus oolong", width: 130 },
        { name: "Tamarind", width: 70 },
      ],
      { width: 155, singular: "tasting note", plural: "tasting notes", toggleWidth: 35 },
    );
    const { row } = buildTableRow([cell]);

    syncBagRow(row);
    expect(cell.dataset.tagOverflow).toBe("true");
    const toggle = cell.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    expect(toggle.textContent).toBe("+1");
    expect(toggle.getAttribute("aria-label")).toBe("Show 1 more tasting note");
    const items = [...cell.querySelectorAll<HTMLElement>("[data-tag-item]")];
    expect(items.map((el) => el.hidden)).toEqual([false, true, false]);
    expect(items[2].offsetTop).toBeGreaterThan(items[0].offsetTop);
    expect(toggle.offsetTop).toBe(items[2].offsetTop);
  });

  it("expands and collapses all overflowing cells in a row together while preserving focus", () => {
    const varieties = buildCell(
      [
        { name: "SL28", width: 100 },
        { name: "SL34", width: 100 },
        { name: "Ruiru 11", width: 100 },
      ],
      { width: 144, singular: "variety", plural: "varieties" },
    );
    const notes = buildCell(
      [
        { name: "Bergamot", width: 120 },
        { name: "White Peach", width: 120 },
        { name: "Jasmine", width: 120 },
        { name: "Black Tea", width: 120 },
      ],
      { width: 192, singular: "tasting note", plural: "tasting notes" },
    );
    const { row } = buildTableRow([varieties, notes]);
    const stop = initBagRowTags(document);

    const varToggle = varieties.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    const noteToggle = notes.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    expect(varToggle.textContent).toBe("+1");
    expect(varToggle.getAttribute("aria-label")).toBe("Show 1 more variety");
    expect(noteToggle.textContent).toBe("+2");

    varToggle.focus();
    varToggle.click();

    expect(row.dataset.rowExpanded).toBe("true");
    expect(varToggle.textContent).toBe("Less");
    expect(varToggle.getAttribute("aria-expanded")).toBe("true");
    expect(varToggle.getAttribute("aria-label")).toBe("Less, collapse row tags");
    expect(varToggle.getAttribute("aria-label")?.startsWith("Less")).toBe(true);
    expect(noteToggle.textContent).toBe("Less");
    expect(noteToggle.getAttribute("aria-expanded")).toBe("true");
    expect(noteToggle.getAttribute("aria-label")).toBe("Less, collapse row tags");
    expect(noteToggle.getAttribute("aria-label")?.startsWith("Less")).toBe(true);
    expect([...varieties.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
    expect([...notes.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
    expect(document.activeElement).toBe(varToggle);

    noteToggle.focus();
    noteToggle.click();

    expect(row.dataset.rowExpanded).toBeUndefined();
    expect(varToggle.textContent).toBe("+1");
    expect(varToggle.getAttribute("aria-expanded")).toBe("false");
    expect(varToggle.getAttribute("aria-label")).toBe("Show 1 more variety");
    expect(noteToggle.textContent).toBe("+2");
    expect(noteToggle.getAttribute("aria-expanded")).toBe("false");
    expect(noteToggle.getAttribute("aria-label")).toBe("Show 2 more tasting notes");
    expect(document.activeElement).toBe(noteToggle);

    stop();
  });

  it("resets hidden state cleanly when container has zero width and clears stale expanded state", () => {
    const cell = buildCell(
      [
        { name: "A", width: 100 },
        { name: "B", width: 100 },
        { name: "C", width: 100 },
      ],
      { width: 144, singular: "variety", plural: "varieties" },
    );
    const { row } = buildTableRow([cell]);
    row.dataset.rowExpanded = "true";
    syncBagRow(row);
    expect(cell.querySelector("[data-tag-toggle]")?.textContent).toBe("Less");

    Object.defineProperty(cell, "clientWidth", { configurable: true, get: () => 0 });
    syncBagRow(row);

    expect(row.dataset.rowExpanded).toBeUndefined();
    expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
    expect([...cell.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
  });

  it("batches DOM reads and writes into O(1) forced reflows across multi-row tables", async () => {
    let dirty = false;
    let forcedReflows = 0;
    const hooks: LayoutHooks = {
      onWrite: () => {
        dirty = true;
      },
      onRead: () => {
        if (dirty) {
          forcedReflows += 1;
          dirty = false;
        }
      },
    };

    const table = document.createElement("table");
    table.dataset.bagTable = "";
    const tbody = document.createElement("tbody");
    const rowCount = 8;

    for (let r = 0; r < rowCount; r++) {
      const row = document.createElement("tr");
      row.dataset.bagRow = "";
      const specs = [
        { width: 144, singular: "process", plural: "processes", chips: [100, 100, 100, 100, 70] },
        { width: 144, singular: "variety", plural: "varieties", chips: [120, 120, 120, 120, 60] },
        { width: 155, singular: "tasting note", plural: "tasting notes", chips: [99, 130, 70, 90, 80] },
      ];
      for (const spec of specs) {
        const td = document.createElement("td");
        td.appendChild(
          buildCell(
            spec.chips.map((w, i) => ({ name: `Tag ${r}-${i}`, width: w })),
            { width: spec.width, singular: spec.singular, plural: spec.plural, toggleWidth: 35, hooks },
          ),
        );
        row.appendChild(td);
      }
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    document.body.appendChild(table);

    const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
    let resolveFonts!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });

    const stop = initBagRowTags(document);
    try {
      // Initial load: Phase 1 makes 0 writes (items already visible, no toggles),
      // Phase 2 reads clean layout, Phase 3 appends toggles, Phase 4 measures toggle widths (1 forced reflow).
      expect(forcedReflows).toBeLessThanOrEqual(2);
      expect(document.querySelectorAll("[data-tag-toggle]")).toHaveLength(rowCount * 3);

      // Re-sync after font load across all 24 already-clamped cells:
      // Phase 1 unhides items/hides toggles -> Phase 2 reads (1) -> Phase 3 unhides toggles -> Phase 4 reads (2).
      forcedReflows = 0;
      dirty = false;
      resolveFonts();
      await ready;
      expect(forcedReflows).toBeLessThanOrEqual(2);
    } finally {
      stop();
      if (fonts) Object.defineProperty(document, "fonts", fonts);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("batches multiple newly intersecting rows from IntersectionObserver into one O(1) pass", () => {
    let dirty = false;
    let forcedReflows = 0;
    const hooks: LayoutHooks = {
      onWrite: () => {
        dirty = true;
      },
      onRead: () => {
        if (dirty) {
          forcedReflows += 1;
          dirty = false;
        }
      },
    };

    let intersect!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof intersect) {
          intersect = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );

    const table = document.createElement("table");
    table.dataset.bagTable = "";
    const tbody = document.createElement("tbody");
    const rows: HTMLTableRowElement[] = [];

    for (let r = 0; r < 15; r++) {
      const row = document.createElement("tr");
      row.dataset.bagRow = "";
      for (let c = 0; c < 3; c++) {
        const td = document.createElement("td");
        td.appendChild(
          buildCell(
            [120, 120, 120, 120].map((w, i) => ({ name: `Chip ${r}-${c}-${i}`, width: w })),
            { width: 144, singular: "tag", plural: "tags", toggleWidth: 34, hooks },
          ),
        );
        row.appendChild(td);
      }
      rows.push(row);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    document.body.appendChild(table);

    const stop = initBagRowTags(document);
    try {
      forcedReflows = 0;
      dirty = false;
      intersect(rows.slice(0, 6).map((row) => ({ target: row, isIntersecting: true })));
      expect(forcedReflows).toBeLessThanOrEqual(2);
      expect(document.querySelectorAll("[data-tag-toggle]")).toHaveLength(18);
    } finally {
      stop();
    }
  });

  it("measures toggle width with max hidden-count digits so +9 to +10 growth never wraps", () => {
    // 10 items: item 0 (100px) on row 1, item 1 (105px) on row 2, items 2..9 overflow.
    // Single-digit toggle "+9" is 34px (105 + 5 + 34 = 144 <= 144), while two-digit "+10" is 42px
    // (105 + 5 + 42 = 152 > 144). Measuring with max digits ("+10") backs off item 1 so "+9" never wraps
    // even if backing off grows the count from 1 digit to 2 digits.
    const chips: ChipSpec[] = [
      { name: "Row1", width: 100 },
      { name: "Row2", width: 105 },
      ...Array.from({ length: 8 }, (_, i) => ({ name: `Extra ${i}`, width: 120 })),
    ];
    const cell = buildCell(chips, {
      width: 144,
      singular: "note",
      plural: "notes",
      toggleWidth: (text) => (text.length >= 3 ? 42 : 34),
    });
    const { row } = buildTableRow([cell]);

    syncBagRow(row);
    expect(cell.dataset.tagOverflow).toBe("true");
    const toggle = cell.querySelector<HTMLButtonElement>("[data-tag-toggle]")!;
    expect(toggle.textContent).toBe("+9");
    const items = [...cell.querySelectorAll<HTMLElement>("[data-tag-item]")];
    // Toggle must remain within 2 rows (row index 0 or 1, i.e., offsetTop <= 28).
    expect(toggle.offsetTop).toBeLessThanOrEqual(28);
    expect(items[0].hidden).toBe(false);
    expect(items[1].hidden).toBe(true);
  });

  it("tolerates subpixel floating-point width noise without false wraps", () => {
    // 44.8 + 5 + 44.8 + 5 + 44.40000000000001 = 144.00000000000001 (floating-point drift over 144)
    const cell = buildCell(
      [
        { name: "A", width: 44.8 },
        { name: "B", width: 44.8 },
        { name: "C", width: 44.40000000000001 },
        { name: "D", width: 144 },
      ],
      { width: 144, singular: "note", plural: "notes" },
    );
    const { row } = buildTableRow([cell]);

    syncBagRow(row);
    expect(cell.dataset.tagOverflow).toBe("false");
    expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
  });

  it("skips clamping and resets expanded/hidden state when tr[data-bag-row] uses mobile grid layout", () => {
    const cell = buildCell(
      [
        { name: "SL28", width: 100 },
        { name: "SL34", width: 100 },
        { name: "Ruiru 11", width: 100 },
      ],
      { width: 144, singular: "variety", plural: "varieties" },
    );
    const { row } = buildTableRow([cell]);

    // Desktop layout clamps overflowing tags
    row.style.display = "table-row";
    syncBagRow(row);
    expect(cell.querySelector("[data-tag-toggle]")?.textContent).toBe("+1");
    expect(cell.dataset.tagReady).toBe("true");

    // Switching to mobile grid layout clears toggle, unhides all items, and clears row/cell state
    row.dataset.rowExpanded = "true";
    row.style.display = "grid";
    syncBagRow(row);

    expect(row.dataset.rowExpanded).toBeUndefined();
    expect(cell.dataset.tagReady).toBeUndefined();
    expect(cell.dataset.tagOverflow).toBeUndefined();
    expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
    expect([...cell.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
  });

  it("skips clamping when the desktop table container is hidden on mobile and ignores mobile cards", () => {
    const mobileList = document.createElement("ul");
    const mobileCard = document.createElement("li");
    mobileCard.dataset.bagCard = "";
    const mobileTags = document.createElement("span");
    mobileTags.className = "chips";
    mobileTags.dataset.tagList = "";
    for (const name of ["SL28", "SL34", "Ruiru 11", "Batian"]) {
      const chip = document.createElement("span");
      chip.className = "chip chip-plain";
      chip.dataset.tagItem = "";
      chip.textContent = name;
      mobileTags.appendChild(chip);
    }
    mobileCard.appendChild(mobileTags);
    mobileList.appendChild(mobileCard);
    document.body.appendChild(mobileList);

    const wrapper = document.createElement("div");
    const cell = buildCell(
      [
        { name: "SL28", width: 100 },
        { name: "SL34", width: 100 },
        { name: "Ruiru 11", width: 100 },
      ],
      { width: 144, singular: "variety", plural: "varieties" },
    );
    const { table, row } = buildTableRow([cell]);
    wrapper.appendChild(table);
    document.body.appendChild(wrapper);

    // Desktop visible: clamps desktop row only, leaves mobile card untouched
    wrapper.style.display = "block";
    row.style.display = "table-row";
    const stop = initBagRowTags(document);
    expect(cell.querySelector("[data-tag-toggle]")?.textContent).toBe("+1");
    expect(mobileCard.querySelector("[data-tag-toggle]")).toBeNull();
    expect([...mobileCard.querySelectorAll("[data-tag-item]")].every((el) => !(el as HTMLElement).hidden)).toBe(true);

    // Mobile viewport: desktop wrapper is display: none, resets desktop row state
    row.dataset.rowExpanded = "true";
    wrapper.style.display = "none";
    syncBagRow(row);
    expect(row.dataset.rowExpanded).toBeUndefined();
    expect(cell.dataset.tagReady).toBeUndefined();
    expect(cell.dataset.tagOverflow).toBeUndefined();
    expect(cell.querySelector("[data-tag-toggle]")).toBeNull();
    expect([...cell.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
    stop();
  });
});
