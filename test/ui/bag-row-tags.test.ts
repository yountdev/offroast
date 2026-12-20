import { afterEach, describe, expect, it, vi } from "vitest";
import { clampTagCell, initBagRowTags, syncBagRow } from "../../src/scripts/bag-row-tags";

interface ChipSpec {
  name: string;
  width: number;
}

/**
 * Simulates flex-wrap layout on a tag list so `offsetTop` reflects real wrapping
 * inside happy-dom (which does not run a CSS layout engine).
 */
function attachWrapLayout(cell: HTMLElement, containerWidth: number, chipWidths: Map<HTMLElement, number>, toggleWidth = 34) {
  const list = cell.querySelector<HTMLElement>("[data-tag-list]")!;
  Object.defineProperty(cell, "clientWidth", { configurable: true, get: () => containerWidth });
  Object.defineProperty(list, "clientWidth", { configurable: true, get: () => containerWidth });

  const gap = 5;
  const rowHeight = 28;

  const computeTop = (target: HTMLElement): number => {
    let x = 0;
    let row = 0;
    for (const child of Array.from(list.children)) {
      if (!(child instanceof HTMLElement) || child.hidden) continue;
      const w = child.hasAttribute("data-tag-toggle") ? toggleWidth : (chipWidths.get(child) ?? 60);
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

  const defineTop = (el: HTMLElement) => {
    Object.defineProperty(el, "offsetTop", { configurable: true, get: () => computeTop(el) });
  };

  for (const child of Array.from(list.children)) {
    if (child instanceof HTMLElement) defineTop(child);
  }

  const origAppendChild = list.appendChild.bind(list);
  list.appendChild = <T extends Node>(node: T): T => {
    const res = origAppendChild(node);
    if (node instanceof HTMLElement) defineTop(node);
    return res;
  };
}

function buildCell(
  chips: ChipSpec[],
  opts: { width: number; singular: string; plural: string; toggleWidth?: number },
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
  attachWrapLayout(cell, opts.width, widths, opts.toggleWidth);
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
    const cell = buildCell(["A", "B", "C"].map((name) => ({ name, width: 40 })),
      { width: 144, singular: "note", plural: "notes" });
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
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe = observe;
      disconnect = disconnect;
    });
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
    document.body.appendChild(cell);

    const overflow = clampTagCell(cell, false);
    expect(overflow).toBe(false);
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
    document.body.appendChild(fitsCell);

    expect(clampTagCell(fitsCell, false)).toBe(true);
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
    document.body.appendChild(wrapsCell);

    expect(clampTagCell(wrapsCell, false)).toBe(true);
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
    document.body.appendChild(cell);

    expect(clampTagCell(cell, false)).toBe(true);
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
    expect(noteToggle.textContent).toBe("Less");
    expect(noteToggle.getAttribute("aria-expanded")).toBe("true");
    expect([...varieties.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
    expect([...notes.querySelectorAll<HTMLElement>("[data-tag-item]")].every((el) => !el.hidden)).toBe(true);
    expect(document.activeElement).toBe(varToggle);

    noteToggle.focus();
    noteToggle.click();

    expect(row.dataset.rowExpanded).toBeUndefined();
    expect(varToggle.textContent).toBe("+1");
    expect(varToggle.getAttribute("aria-expanded")).toBe("false");
    expect(noteToggle.textContent).toBe("+2");
    expect(noteToggle.getAttribute("aria-expanded")).toBe("false");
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
});
