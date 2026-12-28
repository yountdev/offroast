import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bag } from "../../src/lib/db/bags";
import type { DetailData } from "../../src/views/Detail";
import Detail from "../../src/views/Detail.svelte";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const sampleBag: Bag = {
  id: 1,
  name: "Kamwangi AA",
  state: "sealed",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: "bags/1.jpg",
  region: "Kirinyaga",
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Hydrangea" },
  origin: { id: 1, name: "Kenya" },
  amount_g: 250,
  roast_date: "2026-11-20",
  processing: [{ id: 1, name: "Washed", family: null }],
  varietals: [{ id: 2, name: "Landrace", family: null }],
  tasting_notes: [{ id: 3, name: "Blackcurrant", family: "purple" }],
  freezes: [],
  days_frozen: 0,
  days_rested: 20,
  opened_on: null,
  emptied_on: null,
  rest_at_open: null,
  days_open: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-21 09:00:00",
  updated_at: "2026-11-21 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
};

const detailData = (imgSrc: string | null = "/images/bag.jpg"): DetailData => ({
  bag: sampleBag,
  restConfig: null,
  today: "2026-12-10",
  imgSrc,
  price: null,
  agtron: false,
  roastLevel: true,
  coffeeName: true,
  notes: [],
  timeZone: undefined,
});

describe("Detail image attachment", () => {
  it("immediately marks already-cached loaded images as loaded", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);

    const { container } = render(Detail, { props: { data: detailData() } });
    const figure = container.querySelector("figure");
    expect(figure).not.toBeNull();
    expect(figure?.className).toContain("bg-sunken");
    expect(figure?.className).toContain("border-line");
    expect(figure?.className).toContain("bag-photo-frame");
    expect(figure?.querySelector("img")?.className).toContain("bag-photo");
  });

  it("orders rest summary, details, notes, photo, and history on mobile while keeping two-column desktop wrappers", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);

    const { container } = render(Detail, { props: { data: detailData() } });
    const grid = container.querySelector(".lg\\:grid-cols-\\[minmax\\(0\\,2fr\\)_minmax\\(0\\,3fr\\)\\]");
    expect(grid).not.toBeNull();
    const columns = grid?.querySelectorAll(":scope > div");
    expect(columns?.length).toBe(2);
    for (const col of columns ?? []) {
      expect(col.className).toContain("max-lg:contents");
    }
    const restCard = container.querySelector("section.max-lg\\:order-1");
    const detailsCard = container.querySelector("section.max-lg\\:order-2");
    const notesWrap = container.querySelector("div.max-lg\\:order-3");
    const photoFigure = container.querySelector("figure.max-lg\\:order-4");
    const historyWrap = container.querySelector("div.max-lg\\:order-5");
    expect(restCard).not.toBeNull();
    expect(detailsCard?.querySelector("h2")?.textContent).toBe("Details");
    expect(notesWrap?.querySelector("h2")?.textContent).toBe("Notes");
    expect(photoFigure).not.toBeNull();
    expect(historyWrap).not.toBeNull();
  });

  it("immediately hides already-cached broken images", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container } = render(Detail, { props: { data: detailData() } });
    expect(container.querySelector("figure")).toBeNull();
  });

  it("transitions from loading to loaded when the load event fires", async () => {
    let complete = false;
    let naturalWidth = 0;
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(() => complete);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(() => naturalWidth);

    const { container } = render(Detail, { props: { data: detailData() } });
    const figure = container.querySelector("figure")!;
    const img = figure.querySelector("img")!;
    expect(figure.className).not.toContain("bg-sunken");

    complete = true;
    naturalWidth = 600;
    await fireEvent.load(img);

    expect(figure.className).toContain("bg-sunken");
  });

  it("hides the figure and removes listeners when the error event fires", async () => {
    let complete = false;
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(() => complete);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container } = render(Detail, { props: { data: detailData() } });
    const img = container.querySelector("figure img")!;
    const removeSpy = vi.spyOn(img, "removeEventListener");

    complete = true;
    await fireEvent.error(img);

    expect(container.querySelector("figure")).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith("load", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function));
  });

  it("removes load and error listeners on unmount", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container, unmount } = render(Detail, { props: { data: detailData() } });
    const img = container.querySelector("figure img")!;
    const removeSpy = vi.spyOn(img, "removeEventListener");

    unmount();

    expect(removeSpy).toHaveBeenCalledWith("load", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function));
  });
});
