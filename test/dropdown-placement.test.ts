import { describe, expect, it } from "vitest";
import { MAX_LIST_HEIGHT, placeDropdown } from "../src/components/bags/dropdown-placement";

const space = { viewportTop: 0, floor: 800, noticeHeight: 0, listHeight: 500 };

describe("placeDropdown", () => {
  it("opens below at full height when there's room", () => {
    expect(placeDropdown({ ...space, anchor: { top: 100, bottom: 140 } })).toEqual({
      above: false,
      listMaxHeight: MAX_LIST_HEIGHT,
    });
  });

  it("flips above when the list doesn't fit below and there's more room above", () => {
    expect(placeDropdown({ ...space, anchor: { top: 600, bottom: 640 } })).toEqual({
      above: true,
      listMaxHeight: MAX_LIST_HEIGHT,
    });
  });

  it("stays below a short list that fits", () => {
    expect(placeDropdown({ ...space, listHeight: 40, anchor: { top: 600, bottom: 640 } }).above).toBe(false);
  });

  it("shrinks the list to the room left, but not below its minimum", () => {
    const anchor = { top: 20, bottom: 60 };
    expect(placeDropdown({ ...space, floor: 260, anchor }).listMaxHeight).toBe(176);
    expect(placeDropdown({ ...space, floor: 100, anchor }).listMaxHeight).toBe(88);
  });
});
