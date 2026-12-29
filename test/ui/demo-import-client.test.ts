import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddedBags } from "../../src/demo/added";

const { readAddedBags } = vi.hoisted(() => ({
  readAddedBags: vi.fn(),
}));

vi.mock("../../src/demo/added", () => ({ readAddedBags }));

import DemoBagPreviewList from "../../src/components/account/DemoBagPreviewList.svelte";
import { DEMO_IMPORT_EXCLUDED_NOTE, loadAddedBags, missedPhotosMessage } from "../../src/lib/demo-import-client";

beforeEach(() => {
  readAddedBags.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("loadAddedBags", () => {
  it("returns the loaded demo bags when readAddedBags resolves before the timeout", async () => {
    const found: AddedBags = {
      bags: [],
      markImported: vi.fn(),
      photo: () => null,
    };
    readAddedBags.mockResolvedValue(found);

    await expect(loadAddedBags(1_000)).resolves.toBe(found);
    expect(readAddedBags).toHaveBeenCalledTimes(1);
  });

  it("returns null when readAddedBags rejects", async () => {
    readAddedBags.mockRejectedValue(new Error("IndexedDB unavailable"));

    await expect(loadAddedBags(1_000)).resolves.toBeNull();
  });

  it("returns null on timeout and swallows a late rejection without unhandled rejection", async () => {
    vi.useFakeTimers();
    let rejectLate!: (reason: Error) => void;
    readAddedBags.mockImplementation(
      () =>
        new Promise<AddedBags | null>((_, reject) => {
          rejectLate = reject;
        }),
    );

    const pending = loadAddedBags(500);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toBeNull();

    // Reject after the timeout has already won the race.
    rejectLate(new Error("late failure"));
    await Promise.resolve();
  });
});

describe("missedPhotosMessage", () => {
  it("formats singular and plural copy with curly apostrophes", () => {
    expect(missedPhotosMessage(1)).toBe(
      "Your bags are here, but a photo didn’t copy. You can add it from each bag’s page.",
    );
    expect(missedPhotosMessage(2)).toBe(
      "Your bags are here, but 2 photos didn’t copy. You can add them from each bag’s page.",
    );
  });

  it("exports the shared excluded-data note", () => {
    expect(DEMO_IMPORT_EXCLUDED_NOTE).toBe("Orders, prices and demo settings stay behind.");
  });
});

describe("DemoBagPreviewList", () => {
  it("renders all titles without overflow when there are 5 or fewer bags", () => {
    const bags = Array.from({ length: 5 }, (_, i) => ({ key: String(i + 1), title: `Bag ${i + 1}` }));
    render(DemoBagPreviewList, { props: { bags, id: "demo-bags", class: "mt-1 pl-8 text-ui" } });

    const list = screen.getByRole("list");
    expect(list.id).toBe("demo-bags");
    expect(list.className).toContain("muted");
    expect(list.className).toContain("pl-8");
    expect(screen.getAllByRole("listitem").map((el) => el.textContent)).toEqual([
      "Bag 1",
      "Bag 2",
      "Bag 3",
      "Bag 4",
      "Bag 5",
    ]);
  });

  it("truncates to 5 bags and shows an overflow count when there are 6 bags", () => {
    const bags = Array.from({ length: 6 }, (_, i) => ({ key: String(i + 1), title: `Bag ${i + 1}` }));
    render(DemoBagPreviewList, { props: { bags, class: "mt-1.5 text-label" } });

    const list = screen.getByRole("list");
    expect(list.getAttribute("id")).toBeNull();
    expect(list.className).toContain("mt-1.5");
    expect(list.className).toContain("text-label");
    expect(screen.getAllByRole("listitem").map((el) => el.textContent)).toEqual([
      "Bag 1",
      "Bag 2",
      "Bag 3",
      "Bag 4",
      "Bag 5",
      "and 1 more",
    ]);
    expect(screen.queryByText("Bag 6")).toBeNull();
  });
});
