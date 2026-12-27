import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import LiveStatus from "../../src/components/LiveStatus.svelte";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import RoasterChart from "../../src/components/RoasterChart.svelte";
import TagManager from "../../src/components/TagManager.svelte";
import UpNext from "../../src/components/bags/UpNext.svelte";
import SearchBox from "../../src/components/help/SearchBox.svelte";
import RestWindowSettings from "../../src/components/rest/RestWindowSettings.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import { announceInRegion } from "../../src/lib/live-region";
import { buildRewind } from "../../src/lib/rewind";
import { initChart } from "../../src/scripts/chart";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";
import { actions } from "../helpers/astro-actions";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete actions.bags;
  delete actions.settings;
});

describe("LiveStatus", () => {
  it("stays permanently mounted with role=status by default and sr-only visibility", () => {
    const { rerender } = render(LiveStatus, { props: { message: "" } });
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.classList.contains("sr-only")).toBe(true);
    expect(status.classList.contains("hidden")).toBe(false);
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");

    rerender({ message: "3 results" });
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("3 results");
  });

  it("supports visible alerts with zero delay even if debounce is passed", () => {
    vi.useFakeTimers();
    const { rerender } = render(LiveStatus, {
      props: { message: "", politeness: "alert", visibility: "visible", debounce: 300 },
    });
    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.classList.contains("sr-only")).toBe(false);

    rerender({ message: "Network failed", politeness: "alert", visibility: "visible", debounce: 300 });
    expect(alert.textContent).toBe("Network failed");
  });

  it("debounces polite status updates and clears immediately when emptied", async () => {
    vi.useFakeTimers();
    const { rerender } = render(LiveStatus, { props: { message: "", debounce: 250 } });
    const status = screen.getByRole("status");

    await rerender({ message: "1 result", debounce: 250 });
    expect(status.textContent).toBe("");

    await vi.advanceTimersByTimeAsync(150);
    await rerender({ message: "2 results", debounce: 250 });
    await vi.advanceTimersByTimeAsync(150);
    expect(status.textContent).toBe("");

    await vi.advanceTimersByTimeAsync(100);
    expect(status.textContent).toBe("2 results");

    await rerender({ message: "", debounce: 250 });
    expect(status.textContent).toBe("");
  });
});

describe("announceInRegion", () => {
  it("sets text synchronously for new messages and clears cleanly", () => {
    const el = document.createElement("p");
    announceInRegion(el, "First message");
    expect(el.textContent).toBe("First message");

    announceInRegion(el, "Second message");
    expect(el.textContent).toBe("Second message");

    announceInRegion(el, "");
    expect(el.textContent).toBe("");
  });

  it("re-announces a repeated message only when asked, on the next animation frame", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const el = document.createElement("p");
    announceInRegion(el, "Couldn’t open bag.");
    expect(el.textContent).toBe("Couldn’t open bag.");

    announceInRegion(el, "Couldn’t open bag.");
    expect(el.textContent).toBe("Couldn’t open bag.");
    expect(frames).toHaveLength(0);

    announceInRegion(el, "Couldn’t open bag.", { reannounce: true });
    expect(el.textContent).toBe("");
    expect(frames).toHaveLength(1);

    frames[0]!(16);
    expect(el.textContent).toBe("Couldn’t open bag.");

    // Cancels stale frame if a newer message arrives before the frame fires.
    announceInRegion(el, "Couldn’t open bag.", { reannounce: true });
    expect(el.textContent).toBe("");
    announceInRegion(el, "Newer message");
    expect(caf).toHaveBeenCalled();
    expect(el.textContent).toBe("Newer message");

    raf.mockRestore();
    caf.mockRestore();
  });
});

describe("SearchBox live region", () => {
  it("keeps role=status permanently mounted outside the dropdown and announces counts and zero-match without wrapping results", async () => {
    const user = userEvent.setup();
    const { container } = render(SearchBox);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");

    const input = screen.getByRole("searchbox", { name: "Search help" });
    await user.type(input, "rest");

    await waitFor(() => {
      expect(status.textContent).toMatch(/^\d+ results?$/);
    });

    // The results list must stay outside the live region.
    const list = container.querySelector("ul");
    expect(list).not.toBeNull();
    expect(status.contains(list)).toBe(false);
    expect(list!.closest("[aria-live]")).toBeNull();

    // Same persistent DOM node updates for zero-match state.
    await user.clear(input);
    await user.type(input, "zzzzunlikelyqueryzzzz");
    await waitFor(() => {
      expect(status.textContent).toContain("No help matches");
    });
    expect(screen.getByRole("status")).toBe(status);
  });
});

describe("RewindDeck flavor spectrum live region", () => {
  function sampleBags(): Bag[] {
    return [
      {
        id: 1,
        name: "Benti Nenka",
        state: "empty",
        caffeine: "regular",
        decaf_method: null,
        low_caf_reason: null,
        product_url: null,
        image_key: null,
        region: null,
        producer: null,
        farm: null,
        roaster: { id: 1, name: "Sey" },
        origin: { id: 1, name: "Ethiopia" },
        amount_g: 250,
        roast_date: "2026-01-12",
        processing: [{ id: 10, name: "Washed", family: null }],
        varietals: [{ id: 20, name: "Heirloom", family: null }],
        tasting_notes: [
          { id: 30, name: "Jasmine", family: "pink" },
          { id: 31, name: "Peach", family: "stone" },
        ],
        freezes: [],
        days_frozen: 0,
        days_rested: null,
        opened_on: null,
        emptied_on: null,
        rest_at_open: null,
        days_open: null,
        order_id: null,
        item_cents: null,
        created_at: "2026-01-14 09:00:00",
        updated_at: "2026-01-14 09:00:00",
        roast_level: null,
        agtron: null,
        rest_days: null,
        roaster_rest_days: null,
        rest: null,
      },
    ];
  }

  it("keeps the flavor spectrum status region mounted before and across selections", async () => {
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    await user.click(screen.getByRole("switch", { name: "All cards" }));

    const flavorsCard = container.querySelector('article[aria-label="Flavors"]');
    expect(flavorsCard).not.toBeNull();
    const status = flavorsCard!.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.textContent).toBe("");

    const familyButtons = [...flavorsCard!.querySelectorAll('[aria-label="Flavor families"] button')];
    expect(familyButtons.length).toBeGreaterThanOrEqual(2);

    await user.click(familyButtons[0]!);
    expect(flavorsCard!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toMatch(/1 bag$/);

    const firstText = status!.textContent;
    await user.click(familyButtons[1]!);
    expect(flavorsCard!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toMatch(/1 bag$/);
    expect(status!.textContent).not.toBe(firstText);
  });
});

describe("RoasterChart live region", () => {
  it("never toggles the invisible class while announcing bar breakdowns", async () => {
    const bars = [{ id: 1, name: "Sey", total: 3, counts: { open: 1, sealed: 2, frozen: 0, empty: 0 } }];
    render(RoasterChart, { props: { bars } });
    initChart();

    const status = screen.getByRole("status");
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");

    const user = userEvent.setup();
    await user.tab();
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("Sey: 3 bags (2 sealed, 1 open)");

    await user.tab();
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");
  });
});

describe("TagManager live region", () => {
  it("announces filtered counts and Nothing matches through a persistent status region", async () => {
    const options = {
      roasters: [
        { id: 1, name: "Sey", bags: 2 },
        { id: 2, name: "April", bags: 1 },
      ],
      origins: [],
      tags: [],
    } as unknown as Options;

    render(TagManager, { props: { options, list: "roasters" } });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    const user = userEvent.setup();
    const search = screen.getByRole("searchbox", { name: "Search roasters" });

    await user.type(search, "sey");
    await waitFor(() => {
      expect(status.textContent).toBe("1 roaster");
    });

    await user.clear(search);
    await user.type(search, "nope");
    await waitFor(() => {
      expect(status.textContent).toBe("Nothing matches “nope”.");
    });

    await user.clear(search);
    await waitFor(() => {
      expect(status.textContent).toBe("2 roasters");
    });
    expect(screen.getByRole("status")).toBe(status);
  });
});

describe("UpNext live alert", () => {
  const sampleBag: Bag = {
    id: 2,
    name: "Bukeye",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Sey" },
    origin: { id: 1, name: "Burundi" },
    amount_g: 250,
    roast_date: "2026-11-13",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: 36,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-14 09:00:00",
    updated_at: "2026-11-14 09:00:00",
    roast_level: "ultralight",
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
  };

  it("keeps [data-up-next-error] mounted with role=alert without hidden toggling and re-announces repeated errors", async () => {
    await import("../../src/scripts/bag-actions");
    actions.bags = {
      update: vi.fn(async () => ({ error: { message: "Server offline" } })),
    };

    render(UpNext, { props: { bag: sampleBag } });
    const alert = screen.getByRole("alert");
    expect(alert.hasAttribute("data-up-next-error")).toBe(true);
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(alert.textContent).toBe("");

    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Open bag (Bukeye)" });

    // First failure
    await user.click(button);
    await waitFor(() => {
      expect(alert.textContent).toBe("Server offline");
    });
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(button);

    // Repeated identical failure re-announces via animation frame
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });

    await user.click(button);
    await waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(alert.textContent).toBe("");
    frames[0]!(16);
    expect(alert.textContent).toBe("Server offline");
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(button);

    raf.mockRestore();
  });
});

describe("RestWindowSettings live region", () => {
  it("keeps the reset status region mounted and updates text across reset, cancel, edit, and save", async () => {
    const updateRest = vi.fn().mockResolvedValue({ data: DEFAULT_REST_CONFIG });
    actions.settings = { updateRest };

    const initial = structuredClone({ ...DEFAULT_REST_CONFIG, enabled: true });
    initial.windows.ultralight.peak_end = 110;

    const { container } = render(RestWindowSettings, {
      props: { initial, defaults: DEFAULT_REST_CONFIG },
    });

    const levelsSection = container.querySelector("#rest-levels");
    expect(levelsSection).not.toBeNull();

    const status = levelsSection!.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.getAttribute("aria-live")).toBe("polite");
    expect(status!.getAttribute("aria-atomic")).toBe("true");
    expect(status!.classList.contains("sr-only")).toBe(false);
    expect(status!.classList.contains("hidden")).toBe(false);
    expect(status!.classList.contains("invisible")).toBe(false);
    expect(status!.textContent).toBe("");

    const user = userEvent.setup();
    const resetButton = screen.getByRole("button", { name: "Reset to defaults" });

    // Clicking Reset to defaults populates the same mounted live region node.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    // Cancelling reset clears the message while keeping the same node mounted.
    await user.click(screen.getByRole("button", { name: "Cancel reset" }));
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("");

    // Resetting again re-announces on the same node, and manual editing clears it.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
    await user.clear(peakEnd);
    await user.type(peakEnd, "105");
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("");

    // Resetting and saving clears the message on the same node.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(status!.textContent).toBe("");
    });
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
  });
});
