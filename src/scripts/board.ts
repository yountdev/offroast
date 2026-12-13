import { actions, demo, refresh } from "../lib/client";
import { reloadWithToast, showToast } from "./bag-actions";
import { initBoardDrag } from "./board-drag";
import { localToday } from "../shared/dates";
export function initBoard() {
  const board = document.querySelector<HTMLElement>("[data-board]");
  if (board) {
    return initBoardDrag(board, {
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
  }
}
