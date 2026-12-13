import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canDrop,
  compareCardsForColumn,
  dropWhisper,
  initBoardDrag,
  performBagTransition,
  type BoardDragDeps,
} from "../../src/scripts/board-drag";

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

function buildBoard(opts: { emptyHasBags?: boolean } = {}): HTMLElement {
  const emptyHasBags = opts.emptyHasBags ?? true;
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
    <section data-board-column="empty">
      <h2>
        <span data-count>${emptyHasBags ? 1 : 0}</span>
      </h2>
      ${
        emptyHasBags
          ? `<details data-empty-details>
              <summary>
                <span data-empty-show>Show 1 empty bag</span>
                <span data-empty-hide>Hide 1 empty bag</span>
              </summary>
              <ul data-column-list>
                <li data-board-card data-id="3" data-state="empty" data-bag-name="Benti Nenka" data-days-rested="" data-roast-date="2026-10-01" class="relative">
                  <a draggable="false" href="/bags/3">Benti Nenka</a>
                </li>
              </ul>
            </details>`
          : `<p data-empty-placeholder>No empty bags</p>`
      }
    </section>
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
      update: vi.fn().mockResolvedValue({ data: { previous: { state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" } } }),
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
      toast: { message: "El Paraiso frozen.", undo: { type: "thaw", id: 1 } },
    });
  });

  it("thaws then updates with freeze undo and flags partial failure if update fails after thaw", async () => {
    const deps = makeDeps({ thaw: vi.fn().mockResolvedValue({ data: { state: "sealed", opened_on: null, emptied_on: null } }) });
    const res = await performBagTransition(2, "frozen", "open", "Worka", deps);
    expect(deps.thaw).toHaveBeenCalledWith({ id: 2, today: "2026-12-12" });
    expect(deps.update).toHaveBeenCalledWith({ id: 2, state: "open", today: "2026-12-12" });
    expect(res).toEqual({
      toast: {
        message: "Worka thawed and opened.",
        undo: { type: "freeze", id: 2, restore: { state: "sealed", opened_on: null, emptied_on: null } },
      },
    });

    const partialDeps = makeDeps({
      thaw: vi.fn().mockResolvedValue({ data: { state: "sealed" } }),
      update: vi.fn().mockResolvedValue({ error: { message: "Update failed." } }),
    });
    const partialRes = await performBagTransition(2, "frozen", "empty", "Worka", partialDeps);
    expect(partialRes).toEqual({ error: { message: "Update failed." }, partial: true });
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
    openTarget.getBoundingClientRect = () => ({ left: 100, right: 200, top: 10, bottom: 60, width: 100, height: 50 }) as DOMRect;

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

  it("leaves columns already on screen out of the drop dock, and skips the dock when every target is in reach", () => {
    mockReducedMotion();
    const board = buildBoard();
    const stop = initBoardDrag(board, makeDeps());
    const onScreen = () => ({ left: 0, right: 300, top: 100, bottom: 500, width: 300, height: 400 }) as DOMRect;
    document.elementsFromPoint = vi.fn().mockReturnValue([]);

    board.querySelector<HTMLElement>('[data-board-column="open"]')!.getBoundingClientRect = onScreen;
    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });
    expect([...document.querySelectorAll<HTMLElement>("[data-dock-target]")].map((t) => t.dataset.dockTarget)).toEqual([
      "frozen",
      "empty",
    ]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    for (const col of board.querySelectorAll<HTMLElement>("[data-board-column]")) col.getBoundingClientRect = onScreen;
    firePointer(card, "pointerdown", { clientX: 10, clientY: 500 });
    firePointer(window, "pointermove", { clientX: 40, clientY: 500 });
    expect(document.querySelector(".board-drag-ghost")).toBeTruthy();
    expect(document.querySelector(".board-dock")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    stop();
  });

  it("renders a temporary Empty details summary when dropping into a 0-bag Empty column", async () => {
    mockReducedMotion();
    const board = buildBoard({ emptyHasBags: false });
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const card = board.querySelector<HTMLElement>('[data-board-card][data-id="1"]')!;
    const emptyCol = board.querySelector<HTMLElement>('[data-board-column="empty"]')!;
    document.elementsFromPoint = vi.fn().mockReturnValue([emptyCol]);

    firePointer(card, "pointerdown", { clientX: 10, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 30, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 30, clientY: 200 });
    expect(emptyCol.querySelector(".board-drop-cue")?.textContent).toBe("Drop to tuck into Empty");

    firePointer(window, "pointerup", { clientX: 30, clientY: 200 });

    expect(emptyCol.querySelector("[data-count]")?.textContent).toBe("1");
    expect(emptyCol.querySelector("[data-empty-show]")?.textContent).toBe("Show 1 empty bag");

    await vi.waitFor(() => {
      expect(deps.update).toHaveBeenCalledWith({ id: 1, state: "empty", today: "2026-12-12" });
    });

    stop();
  });

  it("shows blocked explanation when hovering an Empty bag over Frozen", () => {
    mockReducedMotion();
    const board = buildBoard();
    const deps = makeDeps();
    const stop = initBoardDrag(board, deps);

    const emptyCard = board.querySelector<HTMLElement>('[data-board-card][data-id="3"]')!;
    const frozenCol = board.querySelector<HTMLElement>('[data-board-column="frozen"]')!;
    document.elementsFromPoint = vi.fn().mockReturnValue([frozenCol]);

    firePointer(emptyCard, "pointerdown", { clientX: 10, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 30, clientY: 10 });
    firePointer(window, "pointermove", { clientX: 30, clientY: 100 });

    expect(frozenCol.dataset.dropBlocked).toBe("true");
    expect(frozenCol.querySelector(".board-drop-cue")?.textContent).toBe("Empty bags can't be frozen");

    firePointer(window, "pointerup", { clientX: 30, clientY: 100 });
    expect(deps.freeze).not.toHaveBeenCalled();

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
});
