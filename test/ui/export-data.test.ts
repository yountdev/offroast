import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportSummary } from "../../src/lib/db/export";

const mockExportSummary = vi.hoisted(() => vi.fn());
const mockCheckRecent = vi.hoisted(() => vi.fn());

vi.mock("astro:actions", () => ({
  actions: {
    account: {
      exportSummary: mockExportSummary,
      checkRecent: mockCheckRecent,
    },
  },
}));

vi.mock("../../src/lib/confirm-identity", () => ({
  withRecentSignIn: (work: () => unknown) => work(),
}));

import ExportData from "../../src/components/ExportData.svelte";

const SAMPLE_SUMMARY: ExportSummary = {
  bags: [
    { state: "open", roast_date: "2026-12-01", count: 3 },
    { state: "sealed", roast_date: "2026-10-01", count: 2 },
    { state: "frozen", roast_date: "2026-02-15", count: 4 },
    { state: "empty", roast_date: "2025-11-20", count: 5 },
    { state: "empty", roast_date: null, count: 2 },
  ],
  counts: { roasters: 4, origins: 3, tags: 7, orders: 2 },
};

beforeEach(() => {
  mockExportSummary.mockReset();
  mockCheckRecent.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ExportData.svelte lazy loading and bucket aggregation", () => {
  it("does not fetch on mount and keeps full backup working without opening the builder", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    mockCheckRecent.mockResolvedValue({ data: { ok: true } });

    render(ExportData, { props: { today: "2026-12-10" } });

    expect(mockExportSummary).not.toHaveBeenCalled();
    expect(document.getElementById("export-builder")).toBeNull();

    const fullBackup = screen.getByRole("link", { name: /Export everything/i });
    expect(fullBackup.getAttribute("href")).toBe("/api/export");
    await fireEvent.click(fullBackup);

    await waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringMatching(/\/api\/export$/)));
    expect(mockExportSummary).not.toHaveBeenCalled();
  });

  it("shows loading state, fetches once, caches across close/reopen, and computes exact bucket counts for all presets", async () => {
    let resolveSummary!: (value: { data: ExportSummary }) => void;
    mockExportSummary.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        }),
    );

    render(ExportData, { props: { today: "2026-12-10" } });

    const chooseBtn = screen.getByRole("button", { name: "Choose" });
    await fireEvent.click(chooseBtn);

    expect(mockExportSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("Loading export options");
    expect(screen.getByRole("button", { name: /Export/i })).toHaveProperty("disabled", true);

    resolveSummary({ data: SAMPLE_SUMMARY });

    const radiogroup = await screen.findByRole("radiogroup", { name: "Roast date range" });

    // Any time: 3 + 2 + 4 + 5 + 2 = 16 bags
    expect(screen.getByText("16 bags, with tags and freezes")).toBeTruthy();
    expect(screen.getByText("4 roasters, 3 origins")).toBeTruthy();
    expect(screen.getByText("7 tags")).toBeTruthy();
    expect(screen.getByText("2 orders, with sellers and subscriptions")).toBeTruthy();

    const stateGroup = screen.getByRole("group", { name: "Bag state" });
    expect(within(stateGroup).getByText("Open").parentElement?.textContent).toContain("3");
    expect(within(stateGroup).getByText("Sealed").parentElement?.textContent).toContain("2");
    expect(within(stateGroup).getByText("Frozen").parentElement?.textContent).toContain("4");
    expect(within(stateGroup).getByText("Empty").parentElement?.textContent).toContain("7");

    // Last 90 days (from 2026-09-11): open (3) + sealed (2) = 5 bags, 2 undated finished left out
    await fireEvent.click(within(radiogroup).getByRole("radio", { name: "Last 90 days" }));
    expect(screen.getByText("2 bags without a roast date left out.")).toBeTruthy();
    expect(screen.getByText(/^5 bags, roasters and origins/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Export$/i }).getAttribute("href")).toContain("from=2026-09-11");

    // This year (from 2026-01-01): open (3) + sealed (2) + frozen (4) = 9 bags, 2 undated left out
    await fireEvent.click(within(radiogroup).getByRole("radio", { name: "This year" }));
    expect(screen.getByText("2 bags without a roast date left out.")).toBeTruthy();
    expect(screen.getByText(/^9 bags, roasters and origins/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Export$/i }).getAttribute("href")).toContain("from=2026-01-01");

    // Custom date range: 2026-01-01 to 2026-10-31 -> sealed (2) + frozen (4) = 6 bags
    await fireEvent.click(within(radiogroup).getByRole("radio", { name: "Custom" }));
    const roastedGroup = screen.getByRole("group", { name: "Roasted" });
    const fromInput = within(roastedGroup).getByLabelText(/^From\b/) as HTMLInputElement;
    const toInput = within(roastedGroup).getByLabelText(/^To\b/) as HTMLInputElement;
    await fireEvent.input(fromInput, { target: { value: "2026-01-01" } });
    await fireEvent.input(toInput, { target: { value: "2026-10-31" } });
    expect(screen.getByText(/^6 bags, roasters and origins/)).toBeTruthy();
    const customHref = screen.getByRole("link", { name: /^Export$/i }).getAttribute("href")!;
    expect(customHref).toContain("from=2026-01-01");
    expect(customHref).toContain("to=2026-10-31");

    // Invalid custom range (from > to) shows alert and disables export
    await fireEvent.input(fromInput, { target: { value: "2026-12-01" } });
    expect(screen.getByRole("alert").textContent).toContain("The start date is after the end date.");
    expect(screen.getByRole("button", { name: /Export/i })).toHaveProperty("disabled", true);

    // Close and reopen: reuses cached summary without a second request
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.getElementById("export-builder")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    expect(screen.getByRole("radiogroup", { name: "Roast date range" })).toBeTruthy();
    expect(mockExportSummary).toHaveBeenCalledTimes(1);
  });

  it("hides orders section checkbox when counts.orders is 0", async () => {
    mockExportSummary.mockResolvedValue({
      data: {
        bags: [{ state: "open", roast_date: "2026-12-01", count: 1 }],
        counts: { roasters: 1, origins: 1, tags: 0, orders: 0 },
      },
    });

    render(ExportData, { props: { today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    await screen.findByRole("radiogroup", { name: "Roast date range" });

    expect(screen.queryByText("Orders and subscriptions")).toBeNull();
    expect(screen.getByRole("link", { name: /^Export$/i }).getAttribute("href")).not.toContain("include=prices");
  });

  it("shows inline alert with working retry button and keeps Export disabled when fetch fails", async () => {
    mockExportSummary
      .mockResolvedValueOnce({ error: { message: "Database temporarily unavailable." } })
      .mockResolvedValueOnce({ data: SAMPLE_SUMMARY });

    render(ExportData, { props: { today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Database temporarily unavailable.");
    expect(screen.getByRole("button", { name: /Export/i })).toHaveProperty("disabled", true);

    const retryBtn = screen.getByRole("button", { name: "Try again" });
    await fireEvent.click(retryBtn);

    await screen.findByRole("radiogroup", { name: "Roast date range" });
    expect(mockExportSummary).toHaveBeenCalledTimes(2);
    expect(screen.getByText("16 bags, with tags and freezes")).toBeTruthy();
  });

  it("handles rejected promises gracefully with retryable error state", async () => {
    mockExportSummary.mockRejectedValueOnce(new Error("Network offline")).mockResolvedValueOnce({ data: SAMPLE_SUMMARY });

    render(ExportData, { props: { today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load export counts.");
    expect(screen.getByRole("button", { name: /Export/i })).toHaveProperty("disabled", true);

    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("radiogroup", { name: "Roast date range" });
    expect(mockExportSummary).toHaveBeenCalledTimes(2);
  });
});
