export const MAX_LIST_HEIGHT = 256;
const MIN_LIST_HEIGHT = 88;
const VIEWPORT_MARGIN = 8;
const DROPDOWN_GAP = 4;
/** The dropdown's own padding and borders around the list. */
const DROPDOWN_CHROME = 12;

interface Space {
  anchor: { top: number; bottom: number };
  viewportTop: number;
  /** The bottom of the visible area, or the top of whatever bar covers it. */
  floor: number;
  /** Room the notice under the list takes, if there is one. */
  noticeHeight: number;
  /** The list's full height, or 0 when there's nothing to list. */
  listHeight: number;
}

/** Opens below the field unless the list doesn't fit there and there's more room above. */
export function placeDropdown({ anchor, viewportTop, floor, noticeHeight, listHeight }: Space) {
  const below = floor - VIEWPORT_MARGIN - (anchor.bottom + DROPDOWN_GAP);
  const above = anchor.top - DROPDOWN_GAP - (viewportTop + VIEWPORT_MARGIN);
  const chrome = DROPDOWN_CHROME + noticeHeight;
  const flip = below < Math.min(MAX_LIST_HEIGHT, listHeight) + chrome && above > below;
  const available = flip ? above : below;
  return {
    above: flip,
    listMaxHeight: Math.min(MAX_LIST_HEIGHT, Math.max(MIN_LIST_HEIGHT, Math.floor(available - chrome))),
  };
}
