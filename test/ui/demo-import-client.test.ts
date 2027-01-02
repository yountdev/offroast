import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddedBags } from "../../src/demo/added";

const { importDemoBags, readAddedBags, shrinkPhoto } = vi.hoisted(() => ({
  importDemoBags: vi.fn(),
  readAddedBags: vi.fn(),
  shrinkPhoto: vi.fn(async (file: File) => file),
}));

vi.mock("astro:actions", () => ({ actions: { account: { importDemoBags } } }));
vi.mock("../../src/demo/added", () => ({ readAddedBags }));
vi.mock("../../src/lib/shrink-photo", () => ({ shrinkPhoto }));

import DemoBagPreviewList from "../../src/components/account/DemoBagPreviewList.svelte";
import {
  DEMO_IMPORT_EXCLUDED_NOTE,
  importAddedBags,
  type LoadAddedResult,
  loadAddedBags,
  missedPhotosMessage,
} from "../../src/lib/demo-import-client";

beforeEach(() => {
  importDemoBags.mockReset();
  readAddedBags.mockReset();
  shrinkPhoto.mockReset().mockImplementation(async (file: File) => file);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("loadAddedBags", () => {
  it("returns ready with the loaded demo bags when readAddedBags resolves before the timeout", async () => {
    const found: AddedBags = {
      bags: [],
      markImported: vi.fn(),
      photo: () => null,
      close: vi.fn(),
    };
    readAddedBags.mockResolvedValue(found);

    const result: LoadAddedResult = await loadAddedBags(1_000);
    expect(result).toEqual({ status: "ready", found });
    expect(readAddedBags).toHaveBeenCalledTimes(1);
    expect(found.close).not.toHaveBeenCalled();
  });

  it("returns empty when readAddedBags resolves to null", async () => {
    readAddedBags.mockResolvedValue(null);

    await expect(loadAddedBags(1_000)).resolves.toEqual({ status: "empty" });
  });

  it("returns error when readAddedBags rejects", async () => {
    readAddedBags.mockRejectedValue(new Error("IndexedDB unavailable"));

    const result = await loadAddedBags(1_000);
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("Couldn’t check");
    }
  });

  it("returns timeout and swallows a late rejection without unhandled rejection", async () => {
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
    const result = await pending;
    expect(result.status).toBe("timeout");
    if (result.status === "timeout") {
      expect(result.error).toContain("took too long");
    }

    // Reject after the timeout has already won the race.
    rejectLate(new Error("late failure"));
    await Promise.resolve();
  });

  it("closes a late-resolving AddedBags handle immediately after a timeout", async () => {
    vi.useFakeTimers();
    let resolveLate!: (value: AddedBags | null) => void;
    readAddedBags.mockImplementation(
      () =>
        new Promise<AddedBags | null>((resolve) => {
          resolveLate = resolve;
        }),
    );

    const pending = loadAddedBags(500);
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;
    expect(result.status).toBe("timeout");

    const lateFound: AddedBags = {
      bags: [],
      markImported: vi.fn(),
      photo: () => null,
      close: vi.fn(),
    };
    resolveLate(lateFound);
    await Promise.resolve();
    await Promise.resolve();

    expect(lateFound.close).toHaveBeenCalledTimes(1);
  });
});

describe("importAddedBags", () => {
  function makeFound(overrides: Partial<AddedBags> = {}): AddedBags {
    return {
      bags: [
        {
          key: "1",
          name: "Bag 1",
          title: "Bag 1",
          state: "sealed",
          opened_on: null,
          emptied_on: null,
          tags: [],
          freezes: [],
        },
        {
          key: "2",
          name: "Bag 2",
          title: "Bag 2",
          state: "sealed",
          opened_on: null,
          emptied_on: null,
          tags: [],
          freezes: [],
        },
      ] as unknown as AddedBags["bags"],
      markImported: vi.fn(),
      photo: () => null,
      close: vi.fn(),
      ...overrides,
    };
  }

  it("records a bag as missed, excludes it from markImported, and clears progress when photo() throws", async () => {
    const found = makeFound({
      photo: (key) => {
        if (key === "1") throw new Error("SQLite photo query failed");
        return new File([new Uint8Array([1, 2, 3])], "2.jpg", { type: "image/jpeg" });
      },
    });
    importDemoBags.mockResolvedValue({
      data: {
        bags: [
          { id: 10, key: "1", photo: true },
          { id: 11, key: "2", photo: true },
        ],
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ image_key: "ok" }), { status: 200 })),
    );

    const progress: string[] = [];
    const outcome = await importAddedBags(found, (msg) => progress.push(msg));

    expect(outcome).toEqual({ ok: true, count: 2, missed: 1 });
    expect(found.markImported).toHaveBeenCalledWith(["2"]);
    expect(progress.at(-1)).toBe("");
  });

  it("keeps the import successful and clears progress when markImported() throws", async () => {
    const found = makeFound({
      markImported: vi.fn(() => {
        throw new Error("SQLite closed");
      }),
    });
    importDemoBags.mockResolvedValue({
      data: {
        bags: [
          { id: 10, key: "1", photo: false },
          { id: 11, key: "2", photo: false },
        ],
      },
    });

    const progress: string[] = [];
    const outcome = await importAddedBags(found, (msg) => progress.push(msg));

    expect(outcome).toEqual({ ok: true, count: 2, missed: 0 });
    expect(found.markImported).toHaveBeenCalledWith(["1", "2"]);
    expect(progress.at(-1)).toBe("");
  });

  it("always clears progress via finally if an unexpected error is thrown", async () => {
    const found = makeFound();
    importDemoBags.mockImplementation(() => {
      throw new Error("Unexpected sync failure");
    });

    const progress: string[] = [];
    await expect(importAddedBags(found, (msg) => progress.push(msg))).rejects.toThrow("Unexpected sync failure");
    expect(progress).toEqual(["Copying…", ""]);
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
