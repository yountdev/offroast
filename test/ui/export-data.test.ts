import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportSummary } from "../../src/lib/db/export";
import { flushMicrotasks } from "../helpers/timing";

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

import ExportData from "../../src/components/ExportData.svelte";
import { NETWORK_ERROR } from "../../src/lib/client";
import { registerConfirm } from "../../src/lib/confirm-identity.svelte";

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
  it("does not fetch on mount, shows honest photo copy, and downloads via fetch Blob without navigating", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:offroast-export");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ format: "offroast", version: 1, bags: [] }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="offroast-2026-12-10.json"',
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    mockCheckRecent.mockResolvedValue({ data: { ok: true } });

    render(ExportData, { props: { today: "2026-12-10" } });

    expect(mockExportSummary).not.toHaveBeenCalled();
    expect(document.getElementById("export-builder")).toBeNull();
    expect(screen.getByText("Data backup")).toBeTruthy();
    expect(screen.getAllByText(/Bag photos are not included/i).length).toBeGreaterThanOrEqual(2);

    const fullBackup = screen.getByRole("link", { name: /Export everything/i });
    expect(fullBackup.getAttribute("href")).toBe("/api/export");
    await fireEvent.click(fullBackup);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/export$/), { credentials: "same-origin" }),
    );
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    expect(assign).not.toHaveBeenCalled();
    expect(mockExportSummary).not.toHaveBeenCalled();
  });

  it.each([
    [403, "Sign in again to export your data.", "Sign in again to export your data."],
    [400, "The start date is after the end date.", "The start date is after the end date."],
    [500, "Internal Server Error", "Couldn't export your data right now. Try again in a moment."],
  ])("shows inline error on HTTP %i from /api/export without navigating away", async (status, body, expected) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));
    mockCheckRecent.mockResolvedValue({ data: { ok: true } });

    render(ExportData, { props: { today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("link", { name: /Export everything/i }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(expected));
    expect(assign).not.toHaveBeenCalled();
  });

  it("handles 500 JSON envelopes, 401 unauthorized, 403 ACCOUNT_DELETING, and 403 step-up retries cleanly", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export-ok");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const ask = vi.fn(async () => true);
    const unregister = registerConfirm(ask);

    try {
      mockCheckRecent.mockResolvedValue({ data: { ok: true } });
      const responses: Array<() => Response> = [
        () =>
          Response.json(
            { error: { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong. Try again in a moment." } },
            { status: 500 },
          ),
        () =>
          Response.json(
            { error: { code: "UNAUTHORIZED", message: "Your session expired. Sign in again." } },
            { status: 401 },
          ),
        () =>
          Response.json(
            { error: { code: "ACCOUNT_DELETING", message: "This account is being deleted." } },
            { status: 403 },
          ),
        () => new Response("Sign in again to export your data.", { status: 403 }),
        () =>
          new Response(JSON.stringify({ format: "offroast", version: 1, bags: [] }), {
            status: 200,
            headers: { "Content-Disposition": 'attachment; filename="offroast-2026-12-10.json"' },
          }),
      ];
      let idx = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => responses[idx++]()),
      );

      render(ExportData, { props: { today: "2026-12-10" } });
      const link = screen.getByRole("link", { name: /Export everything/i });

      // 500 nested JSON envelope shows the string message (never [object Object]).
      await fireEvent.click(link);
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again in a moment."),
      );
      expect(document.body.textContent).not.toContain("[object Object]");

      // 401 unauthorized shows session-expired message and does not open confirmation dialog.
      await fireEvent.click(link);
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Your session expired. Sign in again."));
      expect(ask).not.toHaveBeenCalled();

      // 403 ACCOUNT_DELETING shows deletion notice and does not open confirmation dialog.
      await fireEvent.click(link);
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This account is being deleted."));
      expect(ask).not.toHaveBeenCalled();

      // 403 step-up triggers confirmation dialog and retries the export download.
      await fireEvent.click(link);
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
      expect(ask).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("clears downloading state and announces a network error when res.blob() rejects mid-stream", async () => {
    mockCheckRecent.mockResolvedValue({ data: { ok: true } });
    const brokenResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ "Content-Disposition": 'attachment; filename="offroast-2026-12-10.json"' }),
      blob: vi.fn(async () => {
        throw new TypeError("network error while reading body");
      }),
    } as unknown as Response;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(brokenResponse));

    render(ExportData, { props: { today: "2026-12-10" } });
    const link = screen.getByRole("link", { name: /Export everything/i });
    await fireEvent.click(link);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));
    expect(screen.getByText(NETWORK_ERROR, { selector: ".note-error" })).toBeTruthy();
    expect(link.getAttribute("aria-busy")).toBeNull();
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
    mockExportSummary
      .mockRejectedValueOnce(new Error("Network offline"))
      .mockResolvedValueOnce({ data: SAMPLE_SUMMARY });

    render(ExportData, { props: { today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(NETWORK_ERROR);
    expect(screen.getByRole("button", { name: /Export/i })).toHaveProperty("disabled", true);

    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("radiogroup", { name: "Roast date range" });
    expect(mockExportSummary).toHaveBeenCalledTimes(2);
  });

  it("mounts persistent status and alert live regions before opening and updates them without remounting", async () => {
    let resolveFirst!: (value: { error?: { message: string }; data?: ExportSummary }) => void;
    let resolveSecond!: (value: { error?: { message: string }; data?: ExportSummary }) => void;
    let resolveThird!: (value: { error?: { message: string }; data?: ExportSummary }) => void;

    mockExportSummary
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveThird = resolve)));
    mockCheckRecent.mockResolvedValueOnce({ error: { message: "Please confirm your identity." } });

    render(ExportData, { props: { today: "2026-12-10" } });

    expect(document.getElementById("export-builder")).toBeNull();
    const statusRegion = screen.getByRole("status");
    const alertRegion = screen.getByRole("alert");
    expect(statusRegion.textContent).toBe("");
    expect(alertRegion.textContent).toBe("");

    // Full backup download error updates the persistent alert region while closed
    await fireEvent.click(screen.getByRole("link", { name: /Export everything/i }));
    await waitFor(() => expect(alertRegion.textContent).toBe("Please confirm your identity."));
    expect(screen.getByRole("alert")).toBe(alertRegion);

    // Clear download error by opening builder and testing loading + repeated error
    mockCheckRecent.mockResolvedValueOnce({ data: { ok: true } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ format: "offroast", version: 1, bags: [] }), {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="offroast-2026-12-10.json"' },
        }),
      ),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:ok");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    await fireEvent.click(screen.getByRole("link", { name: /Export everything/i }));
    await waitFor(() => expect(alertRegion.textContent).toBe(""));
    await waitFor(() => expect(statusRegion.textContent).toBe(""));

    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    expect(screen.getByRole("status")).toBe(statusRegion);
    expect(statusRegion.textContent).toBe("Loading export options…");

    // First failure announces error and clears status
    resolveFirst({ error: { message: "Database temporarily unavailable." } });
    await waitFor(() => expect(alertRegion.textContent).toBe("Database temporarily unavailable."));
    expect(statusRegion.textContent).toBe("");
    expect(screen.getByRole("alert")).toBe(alertRegion);

    // Retry clears alert first and re-announces loading status
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(alertRegion.textContent).toBe("");
    expect(statusRegion.textContent).toBe("Loading export options…");
    expect(screen.getByRole("status")).toBe(statusRegion);
    expect(screen.getByRole("alert")).toBe(alertRegion);

    // Repeated failure with the same error string re-populates alert
    resolveSecond({ error: { message: "Database temporarily unavailable." } });
    await waitFor(() => expect(alertRegion.textContent).toBe("Database temporarily unavailable."));
    expect(statusRegion.textContent).toBe("");

    // Successful retry clears both regions
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    resolveThird({ data: SAMPLE_SUMMARY });
    await screen.findByRole("radiogroup", { name: "Roast date range" });
    expect(statusRegion.textContent).toBe("");
    expect(alertRegion.textContent).toBe("");
    expect(screen.getByRole("status")).toBe(statusRegion);
    expect(screen.getByRole("alert")).toBe(alertRegion);

    // Invalid custom date range announces through the same persistent alert node
    await fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
    const roastedGroup = screen.getByRole("group", { name: "Roasted" });
    await fireEvent.input(within(roastedGroup).getByLabelText(/^From\b/), { target: { value: "2026-12-01" } });
    await fireEvent.input(within(roastedGroup).getByLabelText(/^To\b/), { target: { value: "2026-10-31" } });
    expect(screen.getByRole("alert")).toBe(alertRegion);
    expect(alertRegion.textContent).toBe("The start date is after the end date.");
  });

  it("keeps focus on Choose during initial load and manages focus across retry loading, failure, and success", async () => {
    let resolveInitial!: (value: { error?: { message: string }; data?: ExportSummary }) => void;
    let resolveRetryFail!: (value: { error?: { message: string }; data?: ExportSummary }) => void;
    let resolveRetrySuccess!: (value: { error?: { message: string }; data?: ExportSummary }) => void;

    mockExportSummary
      .mockImplementationOnce(() => new Promise((resolve) => (resolveInitial = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveRetryFail = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveRetrySuccess = resolve)));

    render(ExportData, { props: { today: "2026-12-10" } });

    const toggleBtn = screen.getByRole("button", { name: "Choose" });
    toggleBtn.focus();
    await fireEvent.click(toggleBtn);
    expect(document.activeElement).toBe(toggleBtn);

    // Initial failure leaves focus on the toggle button
    resolveInitial({ error: { message: "Temporary outage." } });
    const firstRetryBtn = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(toggleBtn);

    // Clicking Try again moves focus to #export-builder while loading (never document.body)
    firstRetryBtn.focus();
    await fireEvent.click(firstRetryBtn);
    const builderEl = document.getElementById("export-builder")!;
    await waitFor(() => expect(document.activeElement).toBe(builderEl));
    expect(document.activeElement).not.toBe(document.body);

    // Retry failure restores focus to the re-mounted Try again button
    resolveRetryFail({ error: { message: "Still unavailable." } });
    const secondRetryBtn = await screen.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(document.activeElement).toBe(secondRetryBtn));

    // Clicking Try again moves focus back to #export-builder while loading
    await fireEvent.click(secondRetryBtn);
    await waitFor(() => expect(document.activeElement).toBe(builderEl));

    // Retry success moves focus to the first focusable control inside #export-builder
    resolveRetrySuccess({ data: SAMPLE_SUMMARY });
    await screen.findByRole("radiogroup", { name: "Roast date range" });
    const firstCheckbox = within(builderEl).getAllByRole("checkbox")[0];
    await waitFor(() => expect(document.activeElement).toBe(firstCheckbox));
  });

  it.each([true, false])("preserves focus when leaving a pending retry (close builder %s)", async (close) => {
    let resolveRetry!: (value: { data: ExportSummary }) => void;

    mockExportSummary
      .mockResolvedValueOnce({ error: { message: "Temporary outage." } })
      .mockImplementationOnce(() => new Promise((resolve) => (resolveRetry = resolve)));

    render(ExportData, { props: { today: "2026-12-10" } });

    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    const retryBtn = await screen.findByRole("button", { name: "Try again" });
    retryBtn.focus();
    await fireEvent.click(retryBtn);

    const closeBtn = screen.getByRole("button", { name: "Close" });
    closeBtn.focus();
    if (close) {
      await fireEvent.click(closeBtn);
      expect(document.getElementById("export-builder")).toBeNull();
    }
    expect(document.activeElement).toBe(closeBtn);

    resolveRetry({ data: SAMPLE_SUMMARY });
    await flushMicrotasks();
    await tick();
    expect(document.activeElement).toBe(closeBtn);
  });

  it("reloads fresh export counts automatically when a restore completes while the export builder is open", async () => {
    const updatedSummary: ExportSummary = {
      bags: [
        { state: "open", roast_date: "2026-12-01", count: 5 },
        { state: "sealed", roast_date: "2026-10-01", count: 2 },
      ],
      counts: { roasters: 6, origins: 4, tags: 9, orders: 3 },
    };
    mockExportSummary.mockResolvedValueOnce({ data: SAMPLE_SUMMARY }).mockResolvedValueOnce({ data: updatedSummary });

    const plan = {
      bags: { new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }], changed: [], notes: [], same: 0 },
      orders: { new: [], same: 0 },
      subscriptions: { new: [], same: 0 },
      settings: [],
      lists: [],
      problems: [],
    };
    const summary = {
      updated: 0,
      added: {
        bags: 2,
        roasters: 2,
        origins: 1,
        tags: 2,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 0,
        roasters: 0,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 0,
        subscriptions: 0,
        sellers: 0,
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Response.json(body.preview ? { ok: true, plan, reviewed: "rev-1" } : { ok: true, summary });
      }),
    );

    render(ExportData, { props: { today: "2026-12-10" } });

    // Open export builder first and verify initial counts
    await fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    await screen.findByText("16 bags, with tags and freezes");
    expect(mockExportSummary).toHaveBeenCalledTimes(1);

    // Open restore drawer and complete a restore while the export builder remains open
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const backup = JSON.stringify({ format: "offroast", version: 1, bags: [] });
    const file = new File([backup], "backup.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => backup });
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), { target: { files: [file] } });
    await screen.findByRole("heading", { name: "Merging will add 1 bag." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 1 change" }));

    // Export builder reloads automatically without toggling and re-enables Export link
    await waitFor(() => expect(mockExportSummary).toHaveBeenCalledTimes(2));
    await screen.findByText("7 bags, with tags and freezes");
    expect(screen.getByText("6 roasters, 4 origins")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Export$/i })).toBeTruthy();
  });
});
