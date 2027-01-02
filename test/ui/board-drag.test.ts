import { render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canDrop,
  compareCardsForColumn,
  dropWhisper,
  fetchAndSyncBoard,
  initBoardDrag,
  performBagTransition,
  type BoardDragDeps,
} from "../../src/scripts/board-drag";
import type { Bag } from "../../src/lib/db/bags";
import type { Settings } from "../../src/lib/db/stats";
import Board from "../../src/views/Board.svelte";

const sampleSettings: Settings = {
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level: false,
  rewind_dismissed: 0,
  rewind_enabled: false,
  up_next_enabled: true,
  coffee_name_enabled: true,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled: true,
};

function sampleBag(overrides: Partial<Bag>): Bag {
  return {
    id: 1,
    name: "Finca Hartmann",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: "",
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Sey" },
    origin: { id: 1, name: "Panama" },
    amount_g: 250,
    roast_date: "2026-12-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: 11,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-12-01 09:00:00",
    updated_at: "2026-12-01 09:00:00",
    roast_level: "light",
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    ...overrides,
  };
}

function makeDeps(overrides: Partial<BoardDragDeps> = {}): BoardDragDeps {
  return {
    freeze: vi.fn().mockResolvedValue({ data: { state: "frozen" } }),
    thaw: vi.fn().mockResolvedValue({ data: { state: "sealed" } }),
    update: vi.fn().mockResolvedValue({ data: {} }),
    today: () => "2026-12-12",
    showToast: vi.fn(),
    reloadWithToast: vi.fn(),
    syncBoard: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function buildBoard(): HTMLElement {
  const live = document.createElement("div");
  live.dataset.boardLive = "";
  document.body.appendChild(live);

  const board = document.createElement("div");
  board.dataset.board = "";
  board.innerHTML = `
    <section data-board-column="sealed">
      <h2>
        <span data-count>1</span>
      </h2>
      <ul data-column-list>
        <li data-board-card data-id="1" data-state="sealed" data-bag-name="El Paraiso" data-days-rested="14" data-roast-date="2026-11-28" class="relative">
          <a draggable="false" href="/bags/1">El Paraiso</a>
          <div id="bag-menu-board-1" data-bag-menu></div>
        </li>
      </ul>
    </section>
    <section data-board-column="open">
      <h2>
        <span data-count>0</span>
      </h2>
      <p data-empty-placeholder>No open bags. Drag one here.</p>
    </section>
    <section data-board-column="frozen">
      <h2>
        <span data-count>1</span>
      </h2>
      <ul data-column-list>
        <li data-board-card data-id="2" data-state="frozen" data-bag-name="Worka" data-days-rested="20" data-roast-date="2026-11-10" class="relative">
          <a draggable="false" href="/bags/2">Worka</a>
        </li>
      </ul>
    </section>
    <section data-board-column="empty" hidden><ul data-column-list></ul></section>
  `;
  document.body.appendChild(board);
  return board;
}

function firePointer(target: EventTarget, type: string, init: Partial<PointerEventInit> = {}) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    clientX: 0,
    clientY: 0,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function mockReducedMotion() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockReturnValue({ matches: true }),
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  document.body.classList.remove("board-is-dragging");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("canDrop & dropWhisper", () => {
  it("disallows same-column drops and empty -> frozen", () => {
    expect(canDrop("sealed", "sealed")).toBe(false);
    expect(canDrop("empty", "frozen")).toBe(false);
    expect(canDrop("sealed", "open")).toBe(true);
    expect(canDrop("frozen", "empty")).toBe(true);
  });

  it("returns contextual action whispers for every transition including blocked empty -> frozen", () => {
    expect(dropWhisper("sealed", "open")).toBe("Open bag");
    expect(dropWhisper("empty", "open")).toBe("Reopen bag");
    expect(dropWhisper("open", "frozen")).toBe("Freeze today");
    expect(dropWhisper("frozen", "open")).toBe("Thaw & open");
    expect(dropWhisper("frozen", "sealed")).toBe("Thaw");
    expect(dropWhisper("frozen", "empty")).toBe("Thaw & finish");
    expect(dropWhisper("open", "empty")).toBe("Finish bag");
    expect(dropWhisper("open", "sealed")).toBe("Mark sealed");
    expect(dropWhisper("empty", "frozen")).toBe("Empty bags can't be frozen");
  });

  it("sorts active columns by days_rested desc and empty column by roast_date desc", () => {
    const a = { id: 1, name: "Alpha", daysRested: 10, roastDate: "2026-11-01" };
    const b = { id: 2, name: "Beta", daysRested: 20, roastDate: "2026-10-01" };
    expect(compareCardsForColumn(b, a, "open")).toBeLessThan(0);
    expect(compareCardsForColumn(a, b, "empty")).toBeLessThan(0);
  });
});

describe("performBagTransition", () => {
  it("updates state with undo when moving between sealed, open, and empty", async () => {
    const deps = makeDeps();
    const res = await performBagTransition(1, "sealed", "open", "El Paraiso", deps);
    expect(deps.update).toHaveBeenCalledWith({ id: 1, state: "open", today: "2026-12-12" });
    expect(res).toEqual({
      toast: {
        message: "El Paraiso opened.",
        undo: { type: "state", id: 1, state: "sealed" },
      },
    });
  });

  it("includes the previous dates in the undo, and omits them without previous", async () => {
    const deps = makeDeps({
      update: vi.fn().mockResolvedValue({
        data: { previous: { state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" } },
      }),
    });
    const res = await performBagTransition(3, "empty", "open", "Benti Nenka", deps);
    expect(res).toEqual({
      toast: {
        message: "Benti Nenka reopened.",
        undo: { type: "state", id: 3, state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" },
      },
    });

    const bare = await performBagTransition(3, "empty", "open", "Benti Nenka", makeDeps());
    expect(bare).toMatchObject({ toast: { undo: { type: "state", id: 3, state: "empty" } } });
    expect((bare as { toast: { undo: object } }).toast.undo).not.toHaveProperty("opened_on");
  });

  it("freezes with thaw undo when moving to frozen", async () => {
    const deps = makeDeps();
    const res = await performBagTransition(1, "open", "frozen", "El Paraiso", deps);
    expect(deps.freeze).toHaveBeenCalledWith({ id: 1, today: "2026-12-12" });
    expect(res).toEqual({
      toast: { message: "El Paraiso frozen.", tone: "frozen", undo: { type: "thaw", id: 1 } },
    });
  });

  it("thaws atomically to target state with freeze undo and returns error cleanly on failure", async () => {
    const deps = makeDeps({
      thaw: vi.fn().mockResolvedValue({
        data: { state: "open", previous: { state: "sealed", opened_on: null, emptied_on: null } },
      }),
    });
    const res = await performBagTransition(2, "frozen", "open", "Worka", deps);
    expect(deps.thaw).toHaveBeenCalledWith({ id: 2, today: "2026-12-12", state: "open" });
    expect(deps.update).not.toHaveBeenCalled();
    expect(res).toEqual({
      toast: {
        message: "Worka thawed and opened.",
        tone: "open",
        undo: { type: "freeze", id: 2, restore: { state: "sealed", opened_on: null, emptied_on: null } },
      },
    });

    const sameStateDeps = makeDeps({
      thaw: vi.fn().mockResolvedValue({
        data: { state: "sealed", previous: { state: "sealed", opened_on: null, emptied_on: null } },
      }),
    });
    const sameRes = await performBagTransition(2, "frozen", "sealed", "Worka", sameStateDeps);
    expect(sameStateDeps.thaw).toHaveBeenCalledWith({ id: 2, today: "2026-12-12", state: "sealed" });
    expect(sameRes).toEqual({
      toast: {
        message: "Worka thawed.",
        tone: "sealed",
        undo: { type: "freeze", id: 2 },
      },
    });

    const failDeps = makeDeps({
      thaw: vi.fn().mockResolvedValue({ error: { message: "Couldn't reach Off Roast." } }),
    });
    const failRes = await performBagTransition(2, "frozen", "empty", "Worka", failDeps);
    expect(failRes).toEqual({ error: { message: "Couldn't reach Off Roast." } });
    expect(failDeps.update).not.toHaveBeenCalled();
  });
});

describe("initBoardDrag", () => {
  it("strips duplicate IDs from ghost, shows whispers and drop slot, lands on confirm, and syncs without reload", async () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    const sealedCol = board.querySelector<HTMLElement>('[data-board-column="sealed"]')!;
    const openCol = board.querySelector<HTMLElement>('[data-board-column="open"]')!;

    document.elementsFromPoint = vi.fn().mockReturnValue([openCol]);

    firePointer(card, "pointerdown", { clientX: 10, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 10 });

    const ghost = document.querySelector<HTMLElement>(".board-drag-ghost");
    expect(ghost).toBeTruthy();
    expect(ghost?.style.position).toBe("fixed");
    expect(ghost?.classList.contains("relative")).toBe(false);
    expect(ghost?.getAttribute("aria-hidden")).toBe("true");
    expect(ghost?.querySelector("[id]")).toBeNull();
    expect(ghost?.querySelector("[data-bag-menu]")).toBeNull();
    expect(openCol.dataset.dropTarget).toBe("true");
    expect(sealedCol.dataset.dropTarget).toBeUndefined();

    firePointer(window, "pointermove", { clientX: 200, clientY: 10 });
    expect(openCol.dataset.dropActive).toBe("true");
    expect(openCol.querySelector(".board-drop-slot")?.textContent).toBe("Open bag");

    firePointer(window, "pointerup", { clientX: 200, clientY: 10 });

    expect(openCol.contains(card)).toBe(true);
    expect(sealedCol.querySelector("[data-count]")?.textContent).toBe("0");
    expect(sealedCol.querySelector("[data-empty-placeholder]")?.textContent).toBe("No sealed bags");
    expect(openCol.querySelector("[data-count]")?.textContent).toBe("1");

    await vi.waitFor(() => {
      expect(deps.showToast).toHaveBeenCalledWith("El Paraiso opened.", {
        undo: { type: "state", id: 1, state: "sealed" },
      });
      expect(deps.syncBoard).toHaveBeenCalled();
    });
    expect(deps.reloadWithToast).not.toHaveBeenCalled();

    stop();
  });

  it("shows a drop dock while dragging and drops into the column of the hovered dock target", async () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    const openCol = board.querySelector<HTMLElement>('[data-board-column="open"]')!;
    document.elementsFromPoint = vi.fn().mockReturnValue([]);

    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });

    const dock = document.querySelector<HTMLElement>(".board-dock")!;
    expect([...dock.querySelectorAll<HTMLElement>("[data-dock-target]")].map((t) => t.dataset.dockTarget)).toEqual([
      "open",
      "frozen",
      "empty",
    ]);
    const openTarget = dock.querySelector<HTMLElement>('[data-dock-target="open"]')!;
    expect(openTarget.textContent).toContain("Open bag");
    openTarget.getBoundingClientRect = () =>
      ({ left: 100, right: 200, top: 10, bottom: 60, width: 100, height: 50 }) as DOMRect;

    firePointer(window, "pointermove", { clientX: 150, clientY: 30 });
    expect(openTarget.dataset.dockActive).toBe("true");

    firePointer(window, "pointerup", { clientX: 150, clientY: 30 });
    expect(document.querySelector(".board-dock")).toBeNull();
    expect(openCol.contains(card)).toBe(true);

    await vi.waitFor(() => {
      expect(deps.update).toHaveBeenCalledWith({ id: 1, state: "open", today: "2026-12-12" });
    });

    stop();
  });

  it("leaves columns already on screen out of the drop dock, but always offers Empty", () => {
    mockReducedMotion();
    const board = buildBoard();
    const stop = initBoardDrag(board, makeDeps());
    document.elementsFromPoint = vi.fn().mockReturnValue([]);
    for (const col of board.querySelectorAll<HTMLElement>("[data-board-column]:not([hidden])")) {
      col.getBoundingClientRect = () =>
        ({ left: 0, right: 300, top: 100, bottom: 500, width: 300, height: 400 }) as DOMRect;
    }

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });
    expect([...document.querySelectorAll<HTMLElement>("[data-dock-target]")].map((t) => t.dataset.dockTarget)).toEqual([
      "empty",
    ]);

    stop();
  });

  function dropOnEmpty(board: HTMLElement) {
    document.elementsFromPoint = vi.fn().mockReturnValue([]);
    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });
    const target = document.querySelector<HTMLElement>('[data-dock-target="empty"]')!;
    target.getBoundingClientRect = () =>
      ({ left: 100, right: 200, top: 10, bottom: 60, width: 100, height: 50 }) as DOMRect;
    firePointer(window, "pointermove", { clientX: 150, clientY: 30 });
    firePointer(window, "pointerup", { clientX: 150, clientY: 30 });
    return card;
  }

  it("takes a card off the board when it drops on Empty", async () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);
    const card = dropOnEmpty(board);

    expect(card.closest("[hidden]")).toBeTruthy();
    expect(board.querySelector('[data-board-column="sealed"] [data-count]')?.textContent).toBe("0");
    await vi.waitFor(() => {
      expect(deps.update).toHaveBeenCalledWith({ id: 1, state: "empty", today: "2026-12-12" });
      expect(deps.syncBoard).toHaveBeenCalled();
    });

    stop();
  });

  it("puts the card back when marking it empty fails", async () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps({ update: vi.fn().mockResolvedValue({ error: { message: "Could not save." } }) });
    const stop = initBoardDrag(board, deps);
    const card = dropOnEmpty(board);

    await vi.waitFor(() => expect(deps.showToast).toHaveBeenCalled());
    expect(card.closest("[data-board-column]")?.getAttribute("data-board-column")).toBe("sealed");
    expect(board.querySelector('[data-board-column="sealed"] [data-count]')?.textContent).toBe("1");

    stop();
  });

  it("does not hijack a stationary click on the bag title link, and cancels cleanly on Escape or window blur", () => {
    vi.useFakeTimers();
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const link = board.querySelector<HTMLAnchorElement>('[data-board-card][data-id="1"] a')!;
    firePointer(link, "pointerdown", { clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(300);
    // Holding on a link without moving does not start drag
    expect(document.querySelector(".board-drag-ghost")).toBeNull();

    // Moving > 8px starts drag, and window blur cancels it cleanly
    firePointer(window, "pointermove", { clientX: 30, clientY: 10 });
    expect(document.querySelector(".board-drag-ghost")).toBeTruthy();

    window.dispatchEvent(new Event("blur"));
    expect(document.querySelector(".board-drag-ghost")).toBeNull();

    stop();
  });

  it("reverts the move and offers a Retry action toast if the server action fails", async () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps({
      update: vi.fn().mockResolvedValue({ error: { message: "Could not save." } }),
    });
    const stop = initBoardDrag(board, deps);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    const sealedCol = board.querySelector<HTMLElement>('[data-board-column="sealed"]')!;
    const openCol = board.querySelector<HTMLElement>('[data-board-column="open"]')!;
    const placeholder = openCol.querySelector<HTMLElement>("[data-empty-placeholder]")!;

    document.elementsFromPoint = vi.fn().mockReturnValue([openCol]);

    firePointer(card, "pointerdown", { clientX: 10, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 200, clientY: 10 });
    firePointer(window, "pointerup", { clientX: 200, clientY: 10 });

    await vi.waitFor(() => {
      expect(deps.showToast).toHaveBeenCalledWith(
        "Could not save.",
        expect.objectContaining({
          error: true,
          action: expect.objectContaining({ label: "Retry" }),
        }),
      );
    });

    expect(sealedCol.contains(card)).toBe(true);
    expect(sealedCol.querySelector("[data-count]")?.textContent).toBe("1");
    expect(openCol.querySelector("[data-count]")?.textContent).toBe("0");
    expect(placeholder.hidden).toBe(false);

    stop();
  });

  it("caches matchMedia, bottom floor, and dock target bounds across pointermove events and rAF ticks", () => {
    const matchMediaSpy = vi.fn().mockReturnValue({ matches: false });
    Object.defineProperty(window, "matchMedia", { writable: true, value: matchMediaSpy });

    const tabbar = document.createElement("nav");
    tabbar.dataset.tabbar = "";
    const tabbarRectSpy = vi.fn(
      () => ({ left: 0, right: 400, top: 720, bottom: 780, width: 400, height: 60 }) as DOMRect,
    );
    tabbar.getBoundingClientRect = tabbarRectSpy;
    document.body.appendChild(tabbar);

    const getComputedStyleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockReturnValue({ display: "flex" } as CSSStyleDeclaration);

    let rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const board = buildBoard();
    const stop = initBoardDrag(board, makeDeps());
    document.elementsFromPoint = vi.fn().mockReturnValue([]);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });

    const dockTargets = [...document.querySelectorAll<HTMLElement>("[data-dock-target]")];
    expect(dockTargets.length).toBe(3);
    const dockRectSpies = dockTargets.map((target, idx) => {
      const spy = vi.fn(
        () => ({ left: idx * 100, right: idx * 100 + 80, top: 10, bottom: 60, width: 80, height: 50 }) as DOMRect,
      );
      target.getBoundingClientRect = spy;
      return spy;
    });

    // Run 5 pointermoves and 5 animation frames
    for (let i = 1; i <= 5; i++) {
      firePointer(window, "pointermove", { clientX: 40 + i * 10, clientY: 500 });
      const pending = rafQueue;
      rafQueue = [];
      for (const cb of pending) cb(i * 16);
    }

    expect(matchMediaSpy).toHaveBeenCalledTimes(1);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(1);
    expect(tabbarRectSpy).toHaveBeenCalledTimes(1);
    for (const spy of dockRectSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    firePointer(window, "pointercancel", { clientX: 90, clientY: 500 });
    stop();
  });

  it("invalidates cached geometry on resize, orientationchange, and dock animationend during a drag", () => {
    mockReducedMotion();

    const tabbar = document.createElement("nav");
    tabbar.dataset.tabbar = "";
    let tabbarTop = 720;
    const tabbarRectSpy = vi.fn(
      () => ({ left: 0, right: 400, top: tabbarTop, bottom: tabbarTop + 60, width: 400, height: 60 }) as DOMRect,
    );
    tabbar.getBoundingClientRect = tabbarRectSpy;
    document.body.appendChild(tabbar);

    const getComputedStyleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockReturnValue({ display: "flex" } as CSSStyleDeclaration);

    let rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const flushRaf = (ts: number) => {
      const pending = rafQueue;
      rafQueue = [];
      for (const cb of pending) cb(ts);
    };

    const board = buildBoard();
    const stop = initBoardDrag(board, makeDeps());
    document.elementsFromPoint = vi.fn().mockReturnValue([]);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });

    const dock = document.querySelector<HTMLElement>(".board-dock")!;
    const openTarget = dock.querySelector<HTMLElement>('[data-dock-target="open"]')!;
    let openRect = { left: 100, right: 200, top: 10, bottom: 60, width: 100, height: 50 } as DOMRect;
    const openRectSpy = vi.fn(() => openRect);
    openTarget.getBoundingClientRect = openRectSpy;

    // Initial read populates caches
    firePointer(window, "pointermove", { clientX: 150, clientY: 30 });
    flushRaf(16);
    expect(openTarget.dataset.dockActive).toBe("true");
    expect(openRectSpy).toHaveBeenCalledTimes(1);
    expect(tabbarRectSpy).toHaveBeenCalledTimes(1);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(1);

    // animationend invalidates dock rects (e.g., after board-dock-in finishes)
    openRect = { left: 100, right: 200, top: 20, bottom: 70, width: 100, height: 50 } as DOMRect;
    dock.dispatchEvent(new Event("animationend"));
    firePointer(window, "pointermove", { clientX: 150, clientY: 65 });
    expect(openTarget.dataset.dockActive).toBe("true");
    expect(openRectSpy).toHaveBeenCalledTimes(2);
    expect(tabbarRectSpy).toHaveBeenCalledTimes(1);

    // resize invalidates both bottom floor and dock rects
    tabbarTop = 640;
    openRect = { left: 220, right: 320, top: 20, bottom: 70, width: 100, height: 50 } as DOMRect;
    window.dispatchEvent(new Event("resize"));
    firePointer(window, "pointermove", { clientX: 250, clientY: 40 });
    flushRaf(32);
    expect(openTarget.dataset.dockActive).toBe("true");
    expect(openRectSpy).toHaveBeenCalledTimes(3);
    expect(tabbarRectSpy).toHaveBeenCalledTimes(2);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(2);

    // orientationchange invalidates both bottom floor and dock rects
    tabbarTop = 500;
    openRect = { left: 340, right: 440, top: 20, bottom: 70, width: 100, height: 50 } as DOMRect;
    window.dispatchEvent(new Event("orientationchange"));
    firePointer(window, "pointermove", { clientX: 380, clientY: 40 });
    flushRaf(48);
    expect(openTarget.dataset.dockActive).toBe("true");
    expect(openRectSpy).toHaveBeenCalledTimes(4);
    expect(tabbarRectSpy).toHaveBeenCalledTimes(3);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(3);

    firePointer(window, "pointercancel", { clientX: 380, clientY: 40 });
    stop();
  });

  it("shows an error toast with a Reload action when offroast:sync-board fails and is not superseded", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...location, href: "https://offroast.app/board", reload });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Upstream error", { status: 502 }));

    const board = buildBoard();
    const deps = makeDeps({ syncBoard: undefined });
    const stop = initBoardDrag(board, deps);

    window.dispatchEvent(new CustomEvent("offroast:sync-board"));

    await vi.waitFor(() => {
      expect(deps.showToast).toHaveBeenCalledWith(
        "Couldn’t refresh the board.",
        expect.objectContaining({
          error: true,
          action: expect.objectContaining({ label: "Reload" }),
        }),
      );
    });
    expect(reload).not.toHaveBeenCalled();

    const [, opts] = (deps.showToast as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { action: { onClick: () => void } },
    ];
    opts.action.onClick();
    expect(reload).toHaveBeenCalledOnce();

    stop();
    vi.unstubAllGlobals();
  });

  it("suppresses error toast and reload when a sync aborts due to a newer sync or open bag menu popover", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...location, href: "https://offroast.app/board", reload });

    let rejectFirst!: (err: unknown) => void;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValueOnce(
        new Response('<div data-board><section data-board-column="sealed"><span data-count>0</span></section></div>', {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      );

    const board = buildBoard();
    const deps = makeDeps({ syncBoard: undefined });
    const stop = initBoardDrag(board, deps);

    // Trigger first sync, then supersede it with a second sync before the first rejects.
    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    rejectFirst(new TypeError("Failed to fetch"));

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.showToast).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // Open a bag menu popover and trigger a failing sync: should abort silently.
    const menu = document.createElement("div");
    menu.dataset.bagMenu = "";
    board.appendChild(menu);
    const origQuerySelector = board.querySelector.bind(board);
    vi.spyOn(board, "querySelector").mockImplementation((sel: string) =>
      sel === "[data-bag-menu]:popover-open" ? menu : origQuerySelector(sel),
    );
    fetchSpy.mockResolvedValueOnce(new Response("Error", { status: 500 }));

    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.showToast).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    stop();
    vi.unstubAllGlobals();
  });
});

describe("fetchAndSyncBoard", () => {
  it("distinguishes synced, aborted, and failed results", async () => {
    const board = buildBoard();

    expect(await fetchAndSyncBoard(board, () => true)).toBe("aborted");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    expect(await fetchAndSyncBoard(board, () => false)).toBe("failed");

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("NetworkError"));
    expect(await fetchAndSyncBoard(board, () => false)).toBe("failed");

    let aborted = false;
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(async () => {
      aborted = true;
      throw new TypeError("NetworkError");
    });
    expect(await fetchAndSyncBoard(board, () => aborted)).toBe("aborted");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response('<div data-board><section data-board-column="open"><span data-count>2</span></section></div>', {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
    expect(await fetchAndSyncBoard(board, () => false)).toBe("synced");
    expect(board.querySelector('[data-board-column="open"] [data-count]')?.textContent).toBe("2");
  });

  it("swaps the stable board-view container when refreshed HTML transitions to the empty-collection state", async () => {
    const view = document.createElement("div");
    view.dataset.boardView = "";
    view.innerHTML = `
      <div class="page-head"><h1>Board</h1><div data-rest-legend>Legend</div></div>
      <div data-board-tabs><button data-board-tab="open">Open</button></div>
      <div data-board>
        <section data-board-column="open"><span data-count>1</span></section>
      </div>
    `;
    document.body.appendChild(view);
    const board = view.querySelector<HTMLElement>("[data-board]")!;

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        `<div data-board-view>
          <div class="page-head"><h1>Board</h1></div>
          <section data-empty-collection><h2>No bags on hand</h2><a href="/add">Add a bag</a></section>
        </div>`,
        {
          status: 200,
          headers: { "Content-Type": "text/html" },
        },
      ),
    );

    expect(await fetchAndSyncBoard(board, () => false)).toBe("synced");
    expect(view.querySelector("[data-board]")).toBeNull();
    expect(view.querySelector("[data-board-tabs]")).toBeNull();
    expect(view.querySelector("[data-rest-legend]")).toBeNull();
    expect(view.querySelector("[data-empty-collection] h2")?.textContent).toBe("No bags on hand");
    expect(view.querySelector('[data-empty-collection] a[href="/add"]')?.textContent).toBe("Add a bag");
  });

  it("reloads when asked to sync a board that the empty state already replaced", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...location, href: "https://offroast.app/board", reload });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect(await fetchAndSyncBoard(document.createElement("div"), () => false)).toBe("synced");
    expect(reload).toHaveBeenCalledOnce();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("inserts the shared context-aware Open placeholder when dragging the last Open bag to Sealed", async () => {
    mockReducedMotion();
    const board = document.createElement("div");
    board.dataset.board = "";
    board.innerHTML = `
      <section data-board-column="open">
        <h2><span data-count>1</span></h2>
        <ul data-column-list>
          <li data-board-card data-id="1" data-state="open" data-bag-name="El Paraiso" data-days-rested="14" data-roast-date="2026-11-28">
            <a draggable="false" href="/bags/1">El Paraiso</a>
          </li>
        </ul>
      </section>
      <section data-board-column="sealed">
        <h2><span data-count>0</span></h2>
        <p data-empty-placeholder>No sealed bags</p>
      </section>
      <section data-board-column="empty" hidden><ul data-column-list></ul></section>
    `;
    document.body.appendChild(board);

    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    const openCol = board.querySelector<HTMLElement>('[data-board-column="open"]')!;
    const sealedCol = board.querySelector<HTMLElement>('[data-board-column="sealed"]')!;
    document.elementsFromPoint = vi.fn().mockReturnValue([sealedCol]);

    firePointer(card, "pointerdown", { clientX: 10, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 200, clientY: 10 });
    firePointer(window, "pointerup", { clientX: 200, clientY: 10 });

    const placeholder = openCol.querySelector<HTMLElement>("[data-empty-placeholder]");
    expect(placeholder).toBeTruthy();
    expect(placeholder?.textContent).toBe("No open bags. Drag one here.");
    const hint = placeholder?.querySelector("span");
    expect(hint?.textContent).toBe(". Drag one here.");
    expect(hint?.className).toBe("hidden lg:inline");

    stop();
  });
});

describe("Board.svelte empty state and responsive Open copy", () => {
  it("renders the shared empty-collection card for new and returning users and omits column chrome", () => {
    const fresh = render(Board, {
      props: {
        data: {
          bags: [],
          settings: sampleSettings,
          isNew: true,
        },
      },
    });
    expect(fresh.container.querySelector("[data-board-view]")).toBeTruthy();
    expect(fresh.container.querySelector("[data-empty-collection] h2")?.textContent).toBe("Add your first bag");
    expect(fresh.container.querySelector('[data-empty-collection] a[href="/add"]')?.textContent).toBe("Add a bag");
    expect(fresh.container.querySelector("[data-board]")).toBeNull();
    expect(fresh.container.querySelector("[data-board-tabs]")).toBeNull();
    expect(fresh.container.querySelector("[data-rest-legend]")).toBeNull();
    fresh.unmount();

    const returning = render(Board, {
      props: {
        data: {
          bags: [],
          settings: sampleSettings,
        },
      },
    });
    expect(returning.container.querySelector("[data-empty-collection] h2")?.textContent).toBe("No bags on hand");
    expect(returning.container.querySelector('[data-empty-collection] a[href="/add"]')?.textContent).toBe("Add a bag");
    expect(returning.container.querySelector("[data-board]")).toBeNull();
    expect(returning.container.querySelector("[data-board-tabs]")).toBeNull();
  });

  it("renders desktop-only drag guidance in an empty Open column when other bags exist", () => {
    const { container } = render(Board, {
      props: {
        data: {
          bags: [sampleBag({ id: 2, state: "sealed" })],
          settings: sampleSettings,
        },
      },
    });

    const openPlaceholder = container.querySelector<HTMLElement>('[data-board-column="open"] [data-empty-placeholder]');
    expect(openPlaceholder?.textContent).toBe("No open bags. Drag one here.");
    const hint = openPlaceholder?.querySelector("span");
    expect(hint?.textContent).toBe(". Drag one here.");
    expect(hint?.className).toBe("hidden lg:inline");

    const frozenPlaceholder = container.querySelector<HTMLElement>(
      '[data-board-column="frozen"] [data-empty-placeholder]',
    );
    expect(frozenPlaceholder?.textContent).toBe("No frozen bags");
    expect(frozenPlaceholder?.querySelector("span")).toBeNull();
  });
});
