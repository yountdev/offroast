import { createEmptyPlaceholder } from "../lib/board-copy";
import { STATE_LABEL, upperFirst } from "../lib/ui";
import type { BagState } from "../shared/rest";
import type { ToastAction, ToastSpec, ToastTone, UndoSpec } from "../lib/toast";

type ActionResult<T = unknown> = Promise<{ data?: T; error?: { message: string } }>;
type Dates = { doses?: boolean; opened_on: string | null; emptied_on: string | null };

export type SyncResult = "synced" | "aborted" | "failed";

export interface BoardDragDeps {
  freeze: (input: { id: number; today: string }) => ActionResult;
  thaw: (input: {
    id: number;
    today: string;
    state?: "sealed" | "open" | "empty";
  }) => ActionResult<{ state: BagState; previous?: { state: BagState } & Dates } & Dates>;
  update: (input: {
    id: number;
    state: "sealed" | "open" | "empty";
    today: string;
  }) => ActionResult<{ previous?: Dates }>;
  today: () => string;
  showToast: (
    message: string,
    opts?: { error?: boolean; tone?: ToastTone; undo?: UndoSpec; action?: ToastAction },
  ) => void;
  reloadWithToast: (toast?: ToastSpec) => void;
  syncBoard?: (shouldAbort?: () => boolean) => Promise<boolean | SyncResult>;
}

const MOUSE_DRAG_PX = 5;
const MOUSE_LINK_DRAG_PX = 8;
const MOUSE_HOLD_MS = 140;
const TOUCH_LONG_PRESS_MS = 250;
const TOUCH_MOVE_CANCEL_PX = 8;
const MAX_TILT_DEG = 4.5;
const MAX_SCROLL_PX_PER_SEC = 480;
const DOCK_TRAIL_PX = 14;
const MIN_REACHABLE_PX = 80;

export function canDrop(from: BagState, to: BagState): boolean {
  if (from === to) return false;
  if (from === "empty" && to === "frozen") return false;
  return true;
}

export function dropWhisper(from: BagState, to: BagState): string {
  if (from === "empty" && to === "frozen") return "Empty bags can't be frozen";
  if (to === "frozen") return "Freeze today";
  if (to === "empty") return from === "frozen" ? "Thaw & finish" : "Finish bag";
  if (from === "frozen") return to === "open" ? "Thaw & open" : "Thaw";
  if (from === "empty" && to === "open") return "Reopen bag";
  return to === "open" ? "Open bag" : "Mark sealed";
}

export async function performBagTransition(
  id: number,
  from: BagState,
  to: BagState,
  bagName: string,
  deps: Pick<BoardDragDeps, "freeze" | "thaw" | "update" | "today">,
): Promise<{ toast?: ToastSpec; error?: { message: string } }> {
  const today = deps.today();
  const subject = bagName ? `${bagName} ` : "";

  if (to === "frozen") {
    const { error } = await deps.freeze({ id, today });
    if (error) return { error };
    return { toast: { message: upperFirst(`${subject}frozen.`), tone: "frozen", undo: { type: "thaw", id } } };
  }

  if (from === "frozen") {
    const thawed = await deps.thaw({ id, today, state: to });
    if (thawed.error) return { error: thawed.error };
    const previous = thawed.data?.previous;
    const tone = to === "empty" ? "muted" : to === "open" ? "open" : "sealed";
    if (previous && previous.state !== to) {
      const verb = to === "empty" ? "marked empty" : to === "open" ? "opened" : "marked sealed";
      return {
        toast: {
          message: upperFirst(`${subject}thawed and ${verb}.`),
          tone,
          undo: {
            type: "freeze",
            id,
            restore: {
              state: previous.state as "sealed" | "open",
              opened_on: previous.opened_on,
              emptied_on: previous.emptied_on,
            },
          },
        },
      };
    }
    return { toast: { message: upperFirst(`${subject}thawed.`), tone, undo: { type: "freeze", id } } };
  }

  const { data, error } = await deps.update({ id, state: to, today });
  if (error) return { error };
  const previous = data?.previous;
  const verb =
    to === "empty" ? "marked empty" : to === "open" ? (from === "empty" ? "reopened" : "opened") : "marked sealed";
  return {
    toast: {
      message: upperFirst(`${subject}${verb}.`),
      undo: {
        type: "state",
        id,
        state: from,
        ...(previous?.doses && { doses: true }),
        ...(previous && { opened_on: previous.opened_on, emptied_on: previous.emptied_on }),
      },
    },
  };
}

interface CardSortMeta {
  id: number;
  name: string;
  daysRested: number | null;
  roastDate: string;
}

function readSortMeta(card: HTMLElement): CardSortMeta {
  const rawRest = card.dataset.daysRested ?? "";
  const daysRested = rawRest === "" ? null : Number(rawRest);
  return {
    id: Number(card.dataset.id ?? "0"),
    name: card.dataset.bagName ?? "",
    daysRested: Number.isNaN(daysRested) ? null : daysRested,
    roastDate: card.dataset.roastDate ?? "",
  };
}

export function compareCardsForColumn(a: CardSortMeta, b: CardSortMeta, state: BagState): number {
  if (state === "empty") {
    return (
      b.roastDate.localeCompare(a.roastDate) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
      a.id - b.id
    );
  }
  return (
    (b.daysRested ?? -Infinity) - (a.daysRested ?? -Infinity) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
    a.id - b.id
  );
}

function findInsertionRef(list: HTMLElement, card: HTMLElement, state: BagState): HTMLElement | null {
  const meta = readSortMeta(card);
  const siblings = [...list.querySelectorAll<HTMLElement>(":scope > [data-board-card]")].filter((el) => el !== card);
  for (const sibling of siblings) {
    if (compareCardsForColumn(meta, readSortMeta(sibling), state) < 0) {
      return sibling;
    }
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** Batched 2D FLIP animation (1 read phase, 1 write phase, 1 reflow). */
function flipSiblings(container: HTMLElement, mutate: () => void) {
  if (prefersReducedMotion()) {
    mutate();
    return;
  }
  const siblings = [...container.querySelectorAll<HTMLElement>(":scope > [data-board-card]")];
  const before = new Map(
    siblings.map((el) => {
      const r = el.getBoundingClientRect();
      return [el, { left: r.left, top: r.top }];
    }),
  );
  mutate();

  const moved: Array<{ el: HTMLElement; dx: number; dy: number }> = [];
  for (const el of siblings) {
    const prev = before.get(el);
    if (!prev) continue;
    const next = el.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    moved.push({ el, dx, dy });
  }
  if (moved.length === 0) return;

  for (const { el, dx, dy } of moved) {
    el.style.transition = "none";
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  }
  void container.offsetHeight;
  for (const { el } of moved) {
    el.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.transform = "";
    const clear = () => {
      el.style.transition = "";
      el.removeEventListener("transitionend", clear);
    };
    el.addEventListener("transitionend", clear, { once: true });
  }
}

function closeOpenMenus() {
  for (const menu of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open")) {
    menu.hidePopover?.();
  }
}

function adjustCount(column: HTMLElement, delta: number, bump = false): number {
  const el = column.querySelector<HTMLElement>("[data-count]");
  const current = Number(el?.textContent ?? "0");
  const next = Math.max(0, current + delta);
  if (el) {
    el.textContent = String(next);
    if (bump && !prefersReducedMotion()) {
      delete el.dataset.bumped;
      void el.offsetWidth;
      el.dataset.bumped = "true";
      setTimeout(() => delete el.dataset.bumped, 380);
    }
  }
  return next;
}

function captureFocusKey(board: HTMLElement): string | null {
  const active = document.activeElement as HTMLElement | null;
  if (!active || !board.contains(active)) return null;
  const popoverTarget = active.getAttribute("popovertarget");
  if (popoverTarget) return `[popovertarget="${CSS.escape(popoverTarget)}"]`;
  const href = active.getAttribute("href");
  if (href) return `a[href="${CSS.escape(href)}"]`;
  return null;
}

export async function fetchAndSyncBoard(board: HTMLElement, shouldAbort?: () => boolean): Promise<SyncResult> {
  if (shouldAbort?.()) return "aborted";
  // An emptied board was swapped for the empty state, so an undo can only come back with a reload.
  if (!board.isConnected) {
    location.reload();
    return "synced";
  }
  try {
    const res = await fetch(location.href, { headers: { Accept: "text/html" } });
    if (shouldAbort?.()) return "aborted";
    if (!res.ok) return "failed";
    const html = await res.text();
    if (shouldAbort?.()) return "aborted";
    const doc = new DOMParser().parseFromString(html, "text/html");
    const freshBoard = doc.querySelector<HTMLElement>("[data-board]");
    if (shouldAbort?.()) return "aborted";
    if (freshBoard) {
      const focusKey = captureFocusKey(board);
      board.replaceChildren(...freshBoard.children);
      if (focusKey) {
        board.querySelector<HTMLElement>(focusKey)?.focus({ preventScroll: true });
      }
      return "synced";
    }

    const container = board.closest<HTMLElement>("[data-board-view]");
    const freshContainer = doc.querySelector<HTMLElement>("[data-board-view]");
    if (!container || !freshContainer) return "failed";

    const live = container.querySelector<HTMLElement>("[data-board-live]");
    const hadFocus = container.contains(document.activeElement) || document.activeElement === document.body;
    container.replaceChildren(...freshContainer.children);
    if (live) container.appendChild(live);
    if (hadFocus) container.querySelector<HTMLElement>("[data-empty-collection] a")?.focus({ preventScroll: true });
    return "synced";
  } catch {
    return shouldAbort?.() ? "aborted" : "failed";
  }
}

export function initBoardDrag(board: HTMLElement, deps: BoardDragDeps): () => void {
  const controller = new AbortController();
  const { signal } = controller;

  let pointerId: number | null = null;
  let isTouch = false;
  let startedOnLink = false;
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let suppressClick = false;

  let card: HTMLElement | null = null;
  let fromState: BagState | null = null;
  let sourceCol: HTMLElement | null = null;
  let activeCol: HTMLElement | null = null;
  let ghost: HTMLElement | null = null;
  let dropSlot: HTMLElement | null = null;
  let dropSlotParent: HTMLElement | null = null;
  let dropCue: HTMLElement | null = null;
  let tempTargetList: HTMLElement | null = null;
  let hiddenPlaceholder: HTMLElement | null = null;
  let dock: HTMLElement | null = null;
  let dockHover: HTMLElement | null = null;
  let cachedBottomFloor: number | null = null;
  let cachedDockTargets: HTMLElement[] = [];
  let cachedDockRects: Array<{ target: HTMLElement; rect: DOMRect }> | null = null;
  let dragReducedMotion = false;

  let startX = 0;
  let startY = 0;
  let offsetX = 0;
  let offsetY = 0;
  let cardHeight = 0;
  let pointerX = 0;
  let pointerY = 0;
  let prevGhostX = 0;
  let currentTilt = 0;
  let currentScale = 1;
  let currentTrail = 0;
  let lastTickTime = 0;
  let rafId = 0;

  let syncGeneration = 0;

  const columns = () => [...board.querySelectorAll<HTMLElement>("[data-board-column]")];

  function announce(message: string) {
    const live = document.querySelector<HTMLElement>("[data-board-live]");
    if (!live) return;
    live.textContent = "";
    requestAnimationFrame(() => {
      live.textContent = message;
    });
  }

  function removeDropCue() {
    dropCue?.remove();
    dropCue = null;
  }

  function showDropCue(targetCol: HTMLElement, text: string, afterHeader = false) {
    removeDropCue();
    const el = document.createElement("p");
    el.className = "board-drop-cue";
    el.setAttribute("aria-hidden", "true");
    el.textContent = text;
    if (afterHeader) {
      const header = targetCol.querySelector("h2");
      header?.insertAdjacentElement("afterend", el);
    } else {
      targetCol.appendChild(el);
    }
    dropCue = el;
  }

  function removeDropSlot() {
    removeDropCue();
    if (dropSlot && dropSlotParent) {
      const slot = dropSlot;
      const parent = dropSlotParent;
      flipSiblings(parent, () => slot.remove());
    }
    dropSlot = null;
    dropSlotParent = null;
    if (tempTargetList && tempTargetList.children.length === 0) {
      tempTargetList.remove();
    }
    tempTargetList = null;
    if (hiddenPlaceholder) {
      hiddenPlaceholder.hidden = false;
      hiddenPlaceholder = null;
    }
  }

  function placeDropSlot(targetCol: HTMLElement, to: BagState) {
    if (!card) return;
    let list = targetCol.querySelector<HTMLElement>("[data-column-list]");
    if (!list) {
      const placeholder = targetCol.querySelector<HTMLElement>("[data-empty-placeholder]");
      if (placeholder) {
        placeholder.hidden = true;
        hiddenPlaceholder = placeholder;
      }
      list = document.createElement("ul");
      list.dataset.columnList = "";
      list.className = "m-0 grid list-none gap-2 p-0";
      targetCol.appendChild(list);
      tempTargetList = list;
    }

    if (dropSlot && dropSlotParent === list) return;
    removeDropSlot();

    if (!list.isConnected) {
      const placeholder = targetCol.querySelector<HTMLElement>("[data-empty-placeholder]");
      if (placeholder) {
        placeholder.hidden = true;
        hiddenPlaceholder = placeholder;
      }
      targetCol.appendChild(list);
      tempTargetList = list;
    }

    const slot = document.createElement("li");
    slot.className = "board-drop-slot";
    slot.style.height = `${Math.max(48, Math.round(cardHeight))}px`;
    slot.setAttribute("aria-hidden", "true");
    if (fromState) slot.textContent = dropWhisper(fromState, to);

    const ref = findInsertionRef(list, card, to);
    flipSiblings(list, () => {
      list.insertBefore(slot, ref);
    });
    dropSlot = slot;
    dropSlotParent = list;

    const slotRect = slot.getBoundingClientRect();
    if (slotRect.height > 0 && (slotRect.bottom < 0 || slotRect.top > window.innerHeight)) {
      showDropCue(targetCol, "Drops into sorted position", true);
    }
  }

  function setActiveColumn(col: HTMLElement | null) {
    if (activeCol === col) return;
    if (activeCol) delete activeCol.dataset.dropActive;
    activeCol = col;
    if (activeCol && fromState) {
      activeCol.dataset.dropActive = "true";
      const to = activeCol.dataset.boardColumn as BagState | undefined;
      if (to) {
        placeDropSlot(activeCol, to);
        announce(`Over ${STATE_LABEL[to]}: ${dropWhisper(fromState, to).toLowerCase()}`);
      }
    } else {
      removeDropSlot();
    }
  }

  function markDropTargets(from: BagState) {
    for (const col of columns()) {
      const to = col.dataset.boardColumn as BagState | undefined;
      if (to && canDrop(from, to)) {
        col.dataset.dropTarget = "true";
      } else {
        delete col.dataset.dropTarget;
      }
    }
  }

  function clearColumnDecorations() {
    if (activeCol) delete activeCol.dataset.dropActive;
    activeCol = null;
    for (const col of columns()) {
      delete col.dataset.dropTarget;
      delete col.dataset.dropActive;
    }
  }

  function columnFor(state: BagState): HTMLElement | undefined {
    return columns().find((col) => col.dataset.boardColumn === state);
  }

  function inReach(col: HTMLElement): boolean {
    const r = col.getBoundingClientRect();
    return Math.min(r.bottom, getBottomFloor()) - Math.max(r.top, 0) >= MIN_REACHABLE_PX;
  }

  function showDock(from: BagState) {
    removeDock();
    const targets = columns().filter((col) => {
      const to = col.dataset.boardColumn as BagState | undefined;
      return to && canDrop(from, to) && !inReach(col);
    });
    if (targets.length === 0) return;
    const el = document.createElement("div");
    el.className = "board-dock";
    el.setAttribute("aria-hidden", "true");
    const dockTargets: HTMLElement[] = [];
    for (const col of targets) {
      const to = col.dataset.boardColumn as BagState;
      const target = document.createElement("div");
      target.className = `board-dock-target ${[...col.classList].find((c) => c.startsWith("tone-")) ?? ""}`;
      target.dataset.dockTarget = to;
      const name = document.createElement("span");
      name.className = "board-dock-name";
      name.textContent = STATE_LABEL[to];
      const count = document.createElement("span");
      count.className = "board-dock-count";
      count.textContent = col.querySelector("[data-count]")?.textContent ?? "";
      const hint = document.createElement("span");
      hint.className = "board-dock-hint";
      hint.textContent = dropWhisper(from, to);
      for (const part of [name, count, hint]) target.appendChild(part);
      el.appendChild(target);
      dockTargets.push(target);
    }
    document.body.appendChild(el);
    dock = el;
    cachedDockTargets = dockTargets;
    cachedDockRects = null;
    el.addEventListener(
      "animationend",
      () => {
        if (dock === el) {
          cachedDockRects = null;
        }
      },
      { once: true, signal },
    );
  }

  function removeDock() {
    dock?.remove();
    dock = null;
    dockHover = null;
    cachedDockTargets = [];
    cachedDockRects = null;
  }

  function dockTargetAtPoint(x: number, y: number): HTMLElement | null {
    if (!dock) return null;
    if (cachedDockRects === null) {
      cachedDockRects = cachedDockTargets.map((target) => ({
        target,
        rect: target.getBoundingClientRect(),
      }));
    }
    for (const { target, rect: r } of cachedDockRects) {
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return target;
    }
    return null;
  }

  function setDockHover(target: HTMLElement | null) {
    if (dockHover === target) return;
    if (dockHover) delete dockHover.dataset.dockActive;
    dockHover = target;
    if (!target || !fromState) return;
    target.dataset.dockActive = "true";
    const to = target.dataset.dockTarget as BagState;
    announce(`Over ${STATE_LABEL[to]}: ${dropWhisper(fromState, to).toLowerCase()}`);
  }

  function columnAtPoint(x: number, y: number): HTMLElement | null {
    const els = document.elementsFromPoint
      ? document.elementsFromPoint(x, y)
      : [document.elementFromPoint(x, y)].filter(Boolean);
    for (const el of els) {
      const col = (el as Element).closest?.<HTMLElement>("[data-board-column]");
      if (col && board.contains(col)) return col;
    }
    return null;
  }

  function updateHoverFromPointer() {
    if (!active || !fromState) return;
    const dockTarget = dockTargetAtPoint(pointerX, pointerY);
    if (dockTarget) {
      setActiveColumn(null);
      setDockHover(dockTarget);
      return;
    }
    setDockHover(null);
    const col = columnAtPoint(pointerX, pointerY);
    const to = col?.dataset.boardColumn as BagState | undefined;
    setActiveColumn(col && to && canDrop(fromState, to) ? col : null);
  }

  function updateGhostTransform(x: number, y: number, tilt: number, scale: number) {
    if (!ghost) return;
    ghost.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${scale})`;
  }

  function getBottomFloor(): number {
    if (cachedBottomFloor !== null) return cachedBottomFloor;
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    const floor =
      bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
    if (active) cachedBottomFloor = floor;
    return floor;
  }

  function tick(now: number) {
    if (!active || !ghost) return;
    const dt = lastTickTime ? Math.min(0.05, (now - lastTickTime) / 1000) : 1 / 60;
    lastTickTime = now;

    const x = pointerX - offsetX;
    const y = pointerY - offsetY;
    const vx = x - prevGhostX;
    prevGhostX = x;

    const reduced = dragReducedMotion;
    const targetTilt = reduced ? 0 : Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, vx * 0.35));
    currentTilt += (targetTilt - currentTilt) * 0.22;
    if (Math.abs(currentTilt) < 0.05) currentTilt = 0;

    const targetScale = dockHover ? 0.45 : reduced ? 1 : 1.02;
    const targetTrail = dockHover ? 1 : 0;
    currentScale = reduced ? targetScale : currentScale + (targetScale - currentScale) * 0.3;
    currentTrail = reduced ? targetTrail : currentTrail + (targetTrail - currentTrail) * 0.3;
    // Over the dock, slide the shrunken ghost so its top-left trails just below-right of the pointer
    const trailX = currentTrail * (DOCK_TRAIL_PX + offsetX * currentScale);
    const trailY = currentTrail * (DOCK_TRAIL_PX + offsetY * currentScale);
    updateGhostTransform(x + trailX, y + trailY, currentTilt, currentScale);

    const edge = 64;
    const floor = getBottomFloor();
    let scrollDelta = 0;
    if (pointerY < edge) {
      const intensity = Math.max(0, Math.min(1, (edge - pointerY) / edge));
      scrollDelta = -MAX_SCROLL_PX_PER_SEC * intensity * dt;
    } else if (pointerY > floor - edge) {
      const intensity = Math.max(0, Math.min(1, (pointerY - (floor - edge)) / edge));
      scrollDelta = MAX_SCROLL_PX_PER_SEC * intensity * dt;
    }
    if (dockHover || dockTargetAtPoint(pointerX, pointerY)) scrollDelta = 0;
    if (Math.abs(scrollDelta) >= 0.5) {
      const beforeY = window.scrollY;
      window.scrollBy(0, scrollDelta);
      if (window.scrollY !== beforeY) {
        updateHoverFromPointer();
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  function preventTouchScroll(event: TouchEvent) {
    if (active) event.preventDefault();
  }

  function preventContextMenu(event: Event) {
    if (active || pressTimer !== undefined) event.preventDefault();
  }

  function stopTracking() {
    clearTimeout(pressTimer);
    pressTimer = undefined;
    cancelAnimationFrame(rafId);
    rafId = 0;
    lastTickTime = 0;
    document.body.classList.remove("board-is-dragging");
    removeDock();
    cachedBottomFloor = null;
    cachedDockTargets = [];
    cachedDockRects = null;
    dragReducedMotion = false;
    window.removeEventListener("touchmove", preventTouchScroll);
    window.removeEventListener("contextmenu", preventContextMenu);
    pointerId = null;
    active = false;
  }

  function animateGhostTo(
    ghostEl: HTMLElement,
    targetTransform: string,
    opts: { opacity?: string; duration?: number; easing?: string } = {},
  ): Promise<void> {
    if (prefersReducedMotion()) {
      ghostEl.remove();
      return Promise.resolve();
    }
    const duration = opts.duration ?? 190;
    const easing = opts.easing ?? "cubic-bezier(0.22, 1, 0.36, 1)";
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        ghostEl.remove();
        resolve();
      };
      ghostEl.style.transition = `transform ${duration}ms ${easing}, opacity ${duration}ms ease`;
      ghostEl.style.transform = targetTransform;
      if (opts.opacity !== undefined) ghostEl.style.opacity = opts.opacity;
      ghostEl.addEventListener("transitionend", finish, { once: true });
      setTimeout(finish, duration + 40);
    });
  }

  function cancelDrag(animateBack = true, fromEscape = false) {
    const draggedCard = card;
    const ghostEl = ghost;
    const wasActive = active;
    stopTracking();
    removeDropSlot();
    clearColumnDecorations();
    card = null;
    fromState = null;
    sourceCol = null;
    ghost = null;

    if (draggedCard) delete draggedCard.dataset.pressing;
    if (wasActive && fromEscape) {
      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 250);
      announce("Drag cancelled.");
    }

    if (ghostEl && draggedCard && animateBack && !prefersReducedMotion()) {
      const rect = draggedCard.getBoundingClientRect();
      void animateGhostTo(ghostEl, `translate3d(${rect.left}px, ${rect.top}px, 0) rotate(0deg) scale(1)`, {
        duration: 180,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      }).then(() => {
        delete draggedCard.dataset.dragging;
      });
    } else {
      ghostEl?.remove();
      if (draggedCard) delete draggedCard.dataset.dragging;
    }
  }

  function startDrag() {
    if (!card || !fromState || active) return;
    clearTimeout(pressTimer);
    pressTimer = undefined;
    delete card.dataset.pressing;
    active = true;
    syncGeneration++;
    closeOpenMenus();
    window.getSelection?.()?.removeAllRanges();

    const rect = card.getBoundingClientRect();
    cardHeight = rect.height;

    const clone = card.cloneNode(true) as HTMLElement;
    clone.classList.remove("relative");
    clone.classList.add("board-drag-ghost");
    clone.removeAttribute("data-board-card");
    clone.setAttribute("aria-hidden", "true");
    clone.inert = true;
    for (const popover of clone.querySelectorAll("[data-bag-menu]")) popover.remove();
    for (const withId of clone.querySelectorAll("[id]")) withId.removeAttribute("id");
    clone.style.position = "fixed";
    clone.style.top = "0";
    clone.style.left = "0";
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    clone.style.transformOrigin = `${offsetX}px ${offsetY}px`;
    document.body.appendChild(clone);
    ghost = clone;

    prevGhostX = pointerX - offsetX;
    currentTilt = 0;
    dragReducedMotion = prefersReducedMotion();
    cachedBottomFloor = null;
    cachedBottomFloor = getBottomFloor();
    currentScale = dragReducedMotion ? 1 : 1.02;
    currentTrail = 0;
    lastTickTime = 0;
    updateGhostTransform(prevGhostX, pointerY - offsetY, 0, currentScale);

    card.dataset.dragging = "true";
    document.body.classList.add("board-is-dragging");
    markDropTargets(fromState);
    showDock(fromState);
    announce(`Picked up ${card.dataset.bagName ?? "bag"}.`);

    if (isTouch) {
      navigator.vibrate?.(10);
      window.addEventListener("touchmove", preventTouchScroll, { passive: false, signal });
    }

    rafId = requestAnimationFrame(tick);
  }

  function shouldAbortSync(myGen: number): boolean {
    return syncGeneration !== myGen || active || Boolean(board.querySelector("[data-bag-menu]:popover-open"));
  }

  function handleSyncFailure(myGen: number, allowReloadFallback: boolean) {
    if (shouldAbortSync(myGen)) return;
    if (allowReloadFallback) {
      location.reload();
    } else {
      deps.showToast("Couldn’t refresh the board.", {
        error: true,
        action: {
          label: "Reload",
          onClick: () => location.reload(),
        },
      });
    }
  }

  function runSync(myGen: number, allowReloadFallback = false) {
    const doSync = deps.syncBoard ?? ((abort?: () => boolean) => fetchAndSyncBoard(board, abort));
    void doSync(() => shouldAbortSync(myGen))
      .then((rawResult) => {
        const result: SyncResult = rawResult === true ? "synced" : rawResult === false ? "failed" : rawResult;
        if (result === "failed") handleSyncFailure(myGen, allowReloadFallback);
      })
      .catch(() => {
        handleSyncFailure(myGen, allowReloadFallback);
      });
  }

  async function commitDrop(
    draggedCard: HTMLElement,
    from: BagState,
    to: BagState,
    srcCol: HTMLElement,
    tgtCol: HTMLElement,
    ghostEl: HTMLElement | null,
    slotEl: HTMLElement | null,
    tempList: HTMLElement | null,
    hiddenPh: HTMLElement | null,
    dockRect: DOMRect | null = null,
  ) {
    const myGen = ++syncGeneration;
    const id = Number(draggedCard.dataset.id);
    const bagName = draggedCard.dataset.bagName ?? "";

    const originalParent = draggedCard.parentElement;
    const originalNextSibling = draggedCard.nextSibling;
    const tempNodes: Element[] = [];
    const hiddenPlaceholders: HTMLElement[] = [];
    let removedSourceList: HTMLElement | null = null;
    if (tempList) tempNodes.push(tempList);
    if (hiddenPh) hiddenPlaceholders.push(hiddenPh);

    delete draggedCard.dataset.dragging;
    draggedCard.dataset.saving = "true";

    const tuckedIntoEmpty = to === "empty";
    let flyPromise: Promise<void> = Promise.resolve();

    if (tuckedIntoEmpty) {
      const targetList = tgtCol.querySelector<HTMLElement>("[data-column-list]")!;
      const ref = findInsertionRef(targetList, draggedCard, to);
      targetList.insertBefore(draggedCard, ref);

      if (ghostEl && dockRect) {
        flyPromise = animateGhostTo(
          ghostEl,
          `translate3d(${dockRect.left}px, ${dockRect.top}px, 0) rotate(0deg) scale(0.45)`,
          { opacity: "0", duration: 210, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
        );
      }
    } else {
      if (slotEl?.parentElement) {
        slotEl.replaceWith(draggedCard);
      } else {
        let targetList = tgtCol.querySelector<HTMLElement>("[data-column-list]");
        if (!targetList) {
          const ph = tgtCol.querySelector<HTMLElement>("[data-empty-placeholder]");
          if (ph && !hiddenPlaceholders.includes(ph)) {
            ph.hidden = true;
            hiddenPlaceholders.push(ph);
          }
          targetList = document.createElement("ul");
          targetList.dataset.columnList = "";
          targetList.className = "m-0 grid list-none gap-2 p-0";
          tgtCol.appendChild(targetList);
          tempNodes.push(targetList);
        }
        const ref = findInsertionRef(targetList, draggedCard, to);
        targetList.insertBefore(draggedCard, ref);
      }

      if (ghostEl && dockRect && !prefersReducedMotion()) {
        flyPromise = animateGhostTo(
          ghostEl,
          `translate3d(${dockRect.left}px, ${dockRect.top}px, 0) rotate(0deg) scale(0.6)`,
          { opacity: "0", duration: 210, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
        );
      } else if (ghostEl && !prefersReducedMotion()) {
        draggedCard.style.visibility = "hidden";
        const dest = draggedCard.getBoundingClientRect();
        flyPromise = animateGhostTo(ghostEl, `translate3d(${dest.left}px, ${dest.top}px, 0) rotate(0deg) scale(1)`, {
          duration: 190,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }).then(() => {
          draggedCard.style.visibility = "";
        });
      } else {
        ghostEl?.remove();
      }
    }

    const remaining = adjustCount(srcCol, -1);
    adjustCount(tgtCol, 1, true);

    if (remaining === 0 && !srcCol.querySelector("[data-empty-placeholder]")) {
      const srcList = srcCol.querySelector<HTMLElement>("[data-column-list]");
      if (srcList && srcList.children.length === 0) {
        srcList.remove();
        removedSourceList = srcList;
      }
      const p = createEmptyPlaceholder(from);
      srcCol.appendChild(p);
      tempNodes.push(p);
    }

    const result = await performBagTransition(id, from, to, bagName, deps);
    await flyPromise;

    if (result.error) {
      for (const node of tempNodes) node.remove();
      for (const el of hiddenPlaceholders) el.hidden = false;
      if (removedSourceList) srcCol.appendChild(removedSourceList);
      if (originalParent) {
        if (originalNextSibling && originalNextSibling.parentElement === originalParent) {
          originalParent.insertBefore(draggedCard, originalNextSibling);
        } else {
          originalParent.appendChild(draggedCard);
        }
      }
      adjustCount(srcCol, 1);
      adjustCount(tgtCol, -1);
      delete draggedCard.dataset.saving;
      delete draggedCard.dataset.landed;
      draggedCard.style.visibility = "";

      deps.showToast(result.error.message, {
        error: true,
        action: {
          label: "Retry",
          onClick: () => {
            void commitDrop(draggedCard, from, to, srcCol, tgtCol, null, null, null, null);
          },
        },
      });
      announce(`Could not move ${bagName || "bag"}: ${result.error.message}`);
      return;
    }

    delete draggedCard.dataset.saving;
    draggedCard.dataset.state = to;

    if (!tuckedIntoEmpty && draggedCard.isConnected) {
      draggedCard.dataset.landed = to;
      setTimeout(() => {
        if (draggedCard.dataset.landed === to) delete draggedCard.dataset.landed;
      }, 600);
    }

    if (result.toast) {
      deps.showToast(result.toast.message, { tone: result.toast.tone, undo: result.toast.undo });
      announce(result.toast.message);
    }

    const waitMs = prefersReducedMotion() ? 0 : 480;
    setTimeout(() => {
      if (shouldAbortSync(myGen)) return;
      runSync(myGen, true);
    }, waitMs);
  }

  board.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || active) return;
      if (event.pointerType !== "touch" && event.button !== 0) return;

      const target = event.target as Element | null;
      if (!target || target.closest("button, [data-bag-menu]")) return;
      const hitCard = target.closest<HTMLElement>("[data-board-card]");
      if (!hitCard || hitCard.dataset.saving === "true") return;
      const from = hitCard.dataset.state as BagState | undefined;
      const srcCol = hitCard.closest<HTMLElement>("[data-board-column]");
      if (!from || !srcCol) return;

      const rect = hitCard.getBoundingClientRect();
      pointerId = event.pointerId;
      isTouch = event.pointerType === "touch";
      startedOnLink = Boolean(target.closest("a"));
      card = hitCard;
      fromState = from;
      sourceCol = srcCol;
      startX = event.clientX;
      startY = event.clientY;
      pointerX = event.clientX;
      pointerY = event.clientY;
      offsetX = startX - rect.left;
      offsetY = startY - rect.top;

      if (isTouch) {
        hitCard.dataset.pressing = "true";
        window.addEventListener("contextmenu", preventContextMenu, { signal });
        pressTimer = setTimeout(() => {
          pressTimer = undefined;
          startDrag();
        }, TOUCH_LONG_PRESS_MS);
      } else if (!startedOnLink) {
        pressTimer = setTimeout(() => {
          pressTimer = undefined;
          startDrag();
        }, MOUSE_HOLD_MS);
      }
    },
    { signal },
  );

  board.addEventListener(
    "dragstart",
    (event) => {
      if ((event.target as Element | null)?.closest("[data-board-card]")) {
        event.preventDefault();
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointermove",
    (event) => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      pointerX = event.clientX;
      pointerY = event.clientY;

      if (!active) {
        const dist = Math.hypot(pointerX - startX, pointerY - startY);
        if (isTouch) {
          if (dist > TOUCH_MOVE_CANCEL_PX) cancelDrag(false);
        } else {
          const threshold = startedOnLink ? MOUSE_LINK_DRAG_PX : MOUSE_DRAG_PX;
          if (dist > threshold) startDrag();
        }
        return;
      }

      updateHoverFromPointer();
    },
    { signal },
  );

  window.addEventListener(
    "pointerup",
    (event) => {
      if (pointerId === null || event.pointerId !== pointerId) return;
      if (!active || !card || !fromState || !sourceCol) {
        cancelDrag(false);
        return;
      }

      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 0);

      const draggedCard = card;
      const from = fromState;
      const srcCol = sourceCol;
      const dockTarget = dockHover;
      const dockRect = dockTarget?.getBoundingClientRect() ?? null;
      const tgtCol = dockTarget ? columnFor(dockTarget.dataset.dockTarget as BagState) : activeCol;
      const to = tgtCol?.dataset.boardColumn as BagState | undefined;
      const ghostEl = ghost;
      const slotEl = dropSlot;
      const tempList = tempTargetList;
      const hiddenPh = hiddenPlaceholder;

      if (!tgtCol || !to || !canDrop(from, to)) {
        cancelDrag(true);
        return;
      }

      stopTracking();
      removeDropCue();
      clearColumnDecorations();
      card = null;
      fromState = null;
      sourceCol = null;
      ghost = null;
      dropSlot = null;
      dropSlotParent = null;
      tempTargetList = null;
      hiddenPlaceholder = null;

      void commitDrop(draggedCard, from, to, srcCol, tgtCol, ghostEl, slotEl, tempList, hiddenPh, dockRect);
    },
    { signal },
  );

  window.addEventListener(
    "pointercancel",
    (event) => {
      if (pointerId !== null && event.pointerId === pointerId) {
        cancelDrag(true);
      }
    },
    { signal },
  );

  function invalidateDragLayout() {
    if (!active) return;
    cachedBottomFloor = null;
    cachedDockRects = null;
  }

  window.addEventListener("resize", invalidateDragLayout, { signal });
  window.addEventListener("orientationchange", invalidateDragLayout, { signal });

  window.addEventListener(
    "blur",
    () => {
      if (active || pointerId !== null) cancelDrag(true);
    },
    { signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && active) {
        event.preventDefault();
        cancelDrag(true, true);
      }
    },
    { signal },
  );

  window.addEventListener(
    "offroast:sync-board",
    () => {
      const myGen = ++syncGeneration;
      runSync(myGen, false);
    },
    { signal },
  );

  board.addEventListener(
    "click",
    (event) => {
      if (suppressClick) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true, signal },
  );

  return () => {
    cancelDrag(false);
    controller.abort();
  };
}
