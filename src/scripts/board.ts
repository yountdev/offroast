import { actions, demo, refresh } from "../lib/client";
import { reloadWithToast, showToast } from "./bag-actions";
import { initBoardDrag } from "./board-drag";
import { localToday } from "../shared/dates";
const TAB_KEY = "board:column";

function initBoardTabs(board: HTMLElement) {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>("[data-board-tab]")];
  if (!tabs.length) return () => {};
  const select = (state: string) => {
    board.dataset.active = state;
    for (const t of tabs) t.setAttribute("aria-pressed", String(t.dataset.boardTab === state));
    const details = board.querySelector<HTMLDetailsElement>("[data-empty-details]");
    if (state === "empty" && details && matchMedia("(max-width: 63.99rem)").matches) details.open = true;
  };
  const saved = sessionStorage.getItem(TAB_KEY);
  if (saved && tabs.some((t) => t.dataset.boardTab === saved)) select(saved);
  const onClick = (event: Event) => {
    const tab = (event.target as Element).closest<HTMLButtonElement>("[data-board-tab]");
    if (!tab?.dataset.boardTab) return;
    select(tab.dataset.boardTab);
    sessionStorage.setItem(TAB_KEY, tab.dataset.boardTab);
    const top = board.getBoundingClientRect().top + window.scrollY - (tab.parentElement?.offsetHeight ?? 0) - 8;
    if (window.scrollY > top) window.scrollTo({ top });
  };
  const sync = () => {
    for (const t of tabs) {
      const count = board.querySelector(`[data-board-column="${t.dataset.boardTab}"] [data-count]`)?.textContent ?? "";
      const el = t.querySelector("[data-tab-count]");
      if (el && el.textContent !== count) el.textContent = count;
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(board, { subtree: true, childList: true, characterData: true });
  document.addEventListener("click", onClick);
  return () => {
    observer.disconnect();
    document.removeEventListener("click", onClick);
  };
}

export function initBoard() {
  const board = document.querySelector<HTMLElement>("[data-board]");
  if (board) {
    const tabs = initBoardTabs(board);
    const drag = initBoardDrag(board, {
      freeze: (input) => actions.bags.freeze(input),
      thaw: (input) => actions.bags.thaw(input),
      update: (input) => actions.bags.update(input),
      today: localToday,
      showToast,
      reloadWithToast,
      ...(demo
        ? {
            syncBoard: async () => {
              refresh();
              return true;
            },
          }
        : {}),
    });
    return () => {
      tabs();
      drag();
    };
  }
}
