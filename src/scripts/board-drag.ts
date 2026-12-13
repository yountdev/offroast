import type { BagState } from "../shared/rest";
import type { ToastAction, ToastSpec, UndoSpec } from "./bag-actions";

type ActionResult<T = unknown> = Promise<{ data?: T; error?: { message: string } }>;
type Dates = { doses?: boolean; opened_on: string | null; emptied_on: string | null };

export interface BoardDragDeps {
  freeze: (input: { id: number; today: string }) => ActionResult;
  thaw: (input: { id: number; today: string }) => ActionResult<{ state: BagState } & Dates>;
  update: (input: { id: number; state: "sealed" | "open" | "empty"; today: string }) => ActionResult<{ previous?: Dates }>;
  today: () => string;
  showToast: (message: string, opts?: { error?: boolean; undo?: UndoSpec; action?: ToastAction }) => void;
  reloadWithToast: (toast?: ToastSpec) => void;
  syncBoard?: (shouldAbort?: () => boolean) => Promise<boolean>;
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

const EMPTY_COPY: Record<BagState, string> = {
  sealed: "No sealed bags",
  open: "No open bags. Drag one here.",
  frozen: "No frozen bags",
  empty: "No empty bags",
};

const STATE_NAME: Record<BagState, string> = {
  sealed: "Sealed",
  open: "Open",
  frozen: "Frozen",
  empty: "Empty",
};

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

const cap = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

export async function performBagTransition(
  id: number,
  from: BagState,
  to: BagState,
  bagName: string,
  deps: Pick<BoardDragDeps, "freeze" | "thaw" | "update" | "today">,
): Promise<{ toast?: ToastSpec; error?: { message: string }; partial?: boolean }> {
  const today = deps.today();
  const subject = bagName ? `${bagName} ` : "";

  if (to === "frozen") {
    const { error } = await deps.freeze({ id, today });
    if (error) return { error };
    return { toast: { message: cap(`${subject}frozen.`), undo: { type: "thaw", id } } };
  }

  if (from === "frozen") {
    const thawed = await deps.thaw({ id, today });
    if (thawed.error) return { error: thawed.error };
    if (thawed.data?.state !== to) {
      const updated = await deps.update({ id, state: to, today });
      if (updated.error) return { error: updated.error, partial: true };
      const verb = to === "empty" ? "marked empty" : to === "open" ? "opened" : "marked sealed";
      return {
        toast: {
          message: cap(`${subject}thawed and ${verb}.`),
          undo: {
            type: "freeze",
            id,
            restore: thawed.data && {
              state: thawed.data.state as "sealed" | "open",
              opened_on: thawed.data.opened_on,
              emptied_on: thawed.data.emptied_on,
            },
          },
        },
      };
    }
    return { toast: { message: cap(`${subject}thawed.`), undo: { type: "freeze", id } } };
  }

  const { data, error } = await deps.update({ id, state: to, today });
  if (error) return { error };
  const previous = data?.previous;
  const verb =
    to === "empty" ? "marked empty" : to === "open" ? (from === "empty" ? "reopened" : "opened") : "marked sealed";
  return {
    toast: {
      message: cap(`${subject}${verb}.`),
      undo: { type: "state", id, state: from, ...(previous?.doses && { doses: true }), ...(previous && { opened_on: previous.opened_on, emptied_on: previous.emptied_on }) },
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
  for (const menu of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open, [data-more-menu]:popover-open")) {
    menu.hidePopover?.();
  }
}

function pluralEmpty(count: number): string {
  return `${count} ${count === 1 ? "empty bag" : "empty bags"}`;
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
  const showSpan = column.querySelector<HTMLElement>("[data-empty-show]");
  const hideSpan = column.querySelector<HTMLElement>("[data-empty-hide]");
  if (showSpan) showSpan.textContent = `Show ${pluralEmpty(next)}`;
  if (hideSpan) hideSpan.textContent = `Hide ${pluralEmpty(next)}`;
  return next;
}

function isEmptyCollapsed(column: HTMLElement): boolean {
  if (column.dataset.boardColumn !== "empty") return false;
  const details = column.querySelector<HTMLDetailsElement>("[data-empty-details]");
  return !details || !details.open;
}

function captureFocusKey(board: HTMLElement): string | null {
  const active = document.activeElement as HTMLElement | null;
  if (!active || !board.contains(active)) return null;
  const popoverTarget = active.getAttribute("popovertarget");
  if (popoverTarget) return `[popovertarget="${CSS.escape(popoverTarget)}"]`;
  const href = active.getAttribute("href");
  if (href) return `a[href="${CSS.escape(href)}"]`;
  if (active.tagName === "SUMMARY") return "[data-empty-details] > summary";
  return null;
}

export async function fetchAndSyncBoard(board: HTMLElement, shouldAbort?: () => boolean): Promise<boolean> {
  try {
    const res = await fetch(location.href, { headers: { Accept: "text/html" } });
    if (!res.ok || shouldAbort?.()) return false;
    const html = await res.text();
    if (shouldAbort?.()) return false;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const freshBoard = doc.querySelector<HTMLElement>("[data-board]");
    if (!freshBoard || shouldAbort?.()) return false;

    const focusKey = captureFocusKey(board);
    const emptyWasOpen = board.querySelector<HTMLDetailsElement>("[data-empty-details]")?.open ?? false;
    board.replaceChildren(...freshBoard.children);
    const nextDetails = board.querySelector<HTMLDetailsElement>("[data-empty-details]");
    if (nextDetails && emptyWasOpen) nextDetails.open = true;
    if (focusKey) {
      board.querySelector<HTMLElement>(focusKey)?.focus({ preventScroll: true });
    }
    return true;
  } catch {
    return false;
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
  let blockedCol: HTMLElement | null = null;
  let ghost: HTMLElement | null = null;
  let dropSlot: HTMLElement | null = null;
  let dropSlotParent: HTMLElement | null = null;
  let dropCue: HTMLElement | null = null;
  let tempTargetList: HTMLElement | null = null;
  let hiddenPlaceholder: HTMLElement | null = null;
  let dock: HTMLElement | null = null;
  let dockHover: HTMLElement | null = null;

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
    if (isEmptyCollapsed(targetCol)) {
      removeDropSlot();
      showDropCue(targetCol, "Drop to tuck into Empty");
      return;
    }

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

  function clearBlockedColumn() {
    if (!blockedCol) return;
    delete blockedCol.dataset.dropBlocked;
    removeDropCue();
    blockedCol = null;
  }

  function setBlockedColumn(col: HTMLElement | null) {
    if (blockedCol === col) return;
    clearBlockedColumn();
    if (!col || !fromState) return;
    const to = col.dataset.boardColumn as BagState | undefined;
    if (!to) return;
    blockedCol = col;
    col.dataset.dropBlocked = "true";
    showDropCue(col, dropWhisper(fromState, to), true);
  }

  function setActiveColumn(col: HTMLElement | null) {
    if (activeCol === col) return;
    if (activeCol) delete activeCol.dataset.dropActive;
    activeCol = col;
    if (activeCol && fromState) {
      clearBlockedColumn();
      activeCol.dataset.dropActive = "true";
      const to = activeCol.dataset.boardColumn as BagState | undefined;
      if (to) {
        placeDropSlot(activeCol, to);
        announce(`Over ${STATE_NAME[to]}: ${dropWhisper(fromState, to).toLowerCase()}`);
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
    clearBlockedColumn();
    for (const col of columns()) {
      delete col.dataset.dropTarget;
      delete col.dataset.dropActive;
      delete col.dataset.dropBlocked;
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
    for (const col of targets) {
      const to = col.dataset.boardColumn as BagState;
      const target = document.createElement("div");
      target.className = `board-dock-target ${[...col.classList].find((c) => c.startsWith("tone-")) ?? ""}`;
      target.dataset.dockTarget = to;
      const name = document.createElement("span");
      name.className = "board-dock-name";
      name.textContent = STATE_NAME[to];
      const count = document.createElement("span");
      count.className = "board-dock-count";
      count.textContent = col.querySelector("[data-count]")?.textContent ?? "";
      const hint = document.createElement("span");
      hint.className = "board-dock-hint";
      hint.textContent = dropWhisper(from, to);
      for (const part of [name, count, hint]) target.appendChild(part);
      el.appendChild(target);
    }
    document.body.appendChild(el);
    dock = el;
  }

  function removeDock() {
    dock?.remove();
    dock = null;
    dockHover = null;
  }

  function dockTargetAtPoint(x: number, y: number): HTMLElement | null {
    if (!dock) return null;
    for (const target of dock.querySelectorAll<HTMLElement>("[data-dock-target]")) {
      const r = target.getBoundingClientRect();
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
    announce(`Over ${STATE_NAME[to]}: ${dropWhisper(fromState, to).toLowerCase()}`);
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
      clearBlockedColumn();
      setDockHover(dockTarget);
      return;
    }
    setDockHover(null);
    const col = columnAtPoint(pointerX, pointerY);
    const to = col?.dataset.boardColumn as BagState | undefined;
    if (col && to && canDrop(fromState, to)) {
      setActiveColumn(col);
    } else {
      setActiveColumn(null);
      if (col && to && fromState === "empty" && to === "frozen") {
        setBlockedColumn(col);
      } else {
        clearBlockedColumn();
      }
    }
  }

  function updateGhostTransform(x: number, y: number, tilt: number, scale: number) {
    if (!ghost) return;
    ghost.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${scale})`;
  }

  function getBottomFloor(): number {
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    if (bar && getComputedStyle(bar).display !== "none") {
      return bar.getBoundingClientRect().top;
    }
    return window.innerHeight;
  }

  function tick(now: number) {
    if (!active || !ghost) return;
    const dt = lastTickTime ? Math.min(0.05, (now - lastTickTime) / 1000) : 1 / 60;
    lastTickTime = now;

    const x = pointerX - offsetX;
    const y = pointerY - offsetY;
    const vx = x - prevGhostX;
    prevGhostX = x;

    const reduced = prefersReducedMotion();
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
    const easing = opts.easing ?? "cubic-bezier(0.22, 1.15, 0.36, 1)";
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
    currentScale = prefersReducedMotion() ? 1 : 1.02;
    currentTrail = 0;
    lastTickTime = 0;
    updateGhostTransform(prevGhostX, pointerY - offsetY, 0, prefersReducedMotion() ? 1 : 1.02);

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

  function runSync(myGen: number, allowReloadFallback = false) {
    const doSync = deps.syncBoard ?? ((abort?: () => boolean) => fetchAndSyncBoard(board, abort));
    void doSync(() => shouldAbortSync(myGen)).then((synced) => {
      if (!synced && allowReloadFallback && !shouldAbortSync(myGen)) {
        location.reload();
      }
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

    const tuckedIntoEmpty = isEmptyCollapsed(tgtCol);
    let flyPromise: Promise<void> = Promise.resolve();

    if (tuckedIntoEmpty) {
      slotEl?.remove();
      let targetList = tgtCol.querySelector<HTMLElement>("[data-column-list]");
      if (!targetList) {
        const ph = tgtCol.querySelector<HTMLElement>("[data-empty-placeholder]");
        if (ph && !hiddenPlaceholders.includes(ph)) {
          ph.hidden = true;
          hiddenPlaceholders.push(ph);
        }
        const details = document.createElement("details");
        details.dataset.emptyDetails = "";
        details.className = "group";
        details.innerHTML = `
          <summary class="muted inline-flex cursor-pointer items-center text-[0.9rem] hover:text-ink group-open:mb-[0.6rem] pointer-coarse:min-h-11">
            <span data-empty-show class="group-open:hidden">Show 0 empty bags</span>
            <span data-empty-hide class="hidden group-open:inline">Hide 0 empty bags</span>
          </summary>
          <ul data-column-list class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] items-start gap-2 p-0"></ul>
        `;
        tgtCol.appendChild(details);
        tempNodes.push(details);
        targetList = details.querySelector<HTMLElement>("[data-column-list]")!;
      }
      const ref = findInsertionRef(targetList, draggedCard, to);
      targetList.insertBefore(draggedCard, ref);

      if (ghostEl) {
        const anchor = tgtCol.querySelector<HTMLElement>("summary, h2") ?? tgtCol;
        const rect = dockRect ?? anchor.getBoundingClientRect();
        flyPromise = animateGhostTo(
          ghostEl,
          `translate3d(${rect.left}px, ${rect.top}px, 0) rotate(0deg) scale(0.86)`,
          { opacity: "0", duration: 210, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
        );
      }
    } else {
      if (slotEl && slotEl.parentElement) {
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
        flyPromise = animateGhostTo(
          ghostEl,
          `translate3d(${dest.left}px, ${dest.top}px, 0) rotate(0deg) scale(1)`,
          { duration: 190, easing: "cubic-bezier(0.22, 1.15, 0.36, 1)" },
        ).then(() => {
          draggedCard.style.visibility = "";
        });
      } else {
        ghostEl?.remove();
      }
    }

    const remaining = adjustCount(srcCol, -1);
    adjustCount(tgtCol, 1, true);

    if (remaining === 0 && srcCol.dataset.boardColumn !== "empty" && !srcCol.querySelector("[data-empty-placeholder]")) {
      const srcList = srcCol.querySelector<HTMLElement>("[data-column-list]");
      if (srcList && srcList.children.length === 0) {
        srcList.remove();
        removedSourceList = srcList;
      }
      const p = document.createElement("p");
      p.dataset.emptyPlaceholder = "";
      p.className = "muted m-0 text-[0.88rem]";
      p.textContent = EMPTY_COPY[from];
      srcCol.appendChild(p);
      tempNodes.push(p);
    }

    const result = await performBagTransition(id, from, to, bagName, deps);
    await flyPromise;

    if (result.error) {
      if (result.partial) {
        delete draggedCard.dataset.saving;
        deps.showToast(result.error.message, { error: true });
        runSync(myGen, true);
        return;
      }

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
      deps.showToast(result.toast.message, { undo: result.toast.undo });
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
