import type { BagState } from "../shared/rest";

interface BoardEmptyCopy {
  base: string;
  desktopHint?: string;
}

export const BOARD_EMPTY_COPY: Record<BagState, BoardEmptyCopy> = {
  sealed: { base: "No sealed bags" },
  open: { base: "No open bags", desktopHint: ". Drag one here." },
  frozen: { base: "No frozen bags" },
  empty: { base: "No empty bags" },
};

export function createEmptyPlaceholder(state: BagState): HTMLParagraphElement {
  const copy = BOARD_EMPTY_COPY[state];
  const p = document.createElement("p");
  p.dataset.emptyPlaceholder = "";
  p.className = "muted m-0 text-ui";
  p.appendChild(document.createTextNode(copy.base));
  if (copy.desktopHint) {
    const hint = document.createElement("span");
    hint.className = "hidden lg:inline";
    hint.textContent = copy.desktopHint;
    p.appendChild(hint);
  }
  return p;
}
