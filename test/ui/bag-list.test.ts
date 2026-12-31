import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { stopRowTags, stopTableScroll, initBagRowTags, initBagTableScroll } = vi.hoisted(() => {
  const stopRowTags = vi.fn();
  const stopTableScroll = vi.fn();
  return {
    stopRowTags,
    stopTableScroll,
    initBagRowTags: vi.fn(() => stopRowTags),
    initBagTableScroll: vi.fn(() => stopTableScroll),
  };
});

vi.mock("../../src/scripts/bag-actions", () => ({}));
vi.mock("../../src/scripts/bag-row-tags", () => ({ initBagRowTags }));
vi.mock("../../src/scripts/bag-table-scroll", () => ({ initBagTableScroll }));

import "../../src/scripts/bag-list";

describe("bag-list lifecycle", () => {
  beforeEach(() => {
    initBagRowTags.mockClear();
    initBagTableScroll.mockClear();
    stopRowTags.mockClear();
    stopTableScroll.mockClear();
  });

  afterEach(() => {
    document.dispatchEvent(new Event("astro:before-swap"));
    document.body.replaceChildren();
  });

  it("skips initialization on astro:page-load when no [data-bag-table] exists", () => {
    document.body.innerHTML = `<main><p>No table on this page</p></main>`;

    document.dispatchEvent(new Event("astro:page-load"));

    expect(initBagRowTags).not.toHaveBeenCalled();
    expect(initBagTableScroll).not.toHaveBeenCalled();
  });

  it("initializes row tags and table scroll on astro:page-load and cleans both up once on astro:before-swap", () => {
    document.body.innerHTML = `<div><table data-bag-table></table></div>`;

    document.dispatchEvent(new Event("astro:page-load"));

    expect(initBagRowTags).toHaveBeenCalledOnce();
    expect(initBagTableScroll).toHaveBeenCalledOnce();
    expect(stopRowTags).not.toHaveBeenCalled();
    expect(stopTableScroll).not.toHaveBeenCalled();

    document.dispatchEvent(new Event("astro:before-swap"));

    expect(stopRowTags).toHaveBeenCalledOnce();
    expect(stopTableScroll).toHaveBeenCalledOnce();

    // Subsequent astro:before-swap events must not invoke the same cleanup callbacks again.
    document.dispatchEvent(new Event("astro:before-swap"));

    expect(stopRowTags).toHaveBeenCalledOnce();
    expect(stopTableScroll).toHaveBeenCalledOnce();
  });
});
