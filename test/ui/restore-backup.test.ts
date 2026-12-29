import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockWithRecentSignIn = vi.hoisted(() => vi.fn((work: () => unknown) => work()));

vi.mock("../../src/lib/confirm-identity.svelte", () => ({
  withRecentSignIn: mockWithRecentSignIn,
}));

import RestoreBackup from "../../src/components/RestoreBackup.svelte";

const VALID_BACKUP = {
  format: "offroast",
  version: 1,
  exported_at: "2026-12-28T00:00:00.000Z",
  roasters: [{ id: 1, name: "Sey", rest_min_days: 10 }],
  origins: [{ id: 1, name: "Ethiopia" }],
  tags: [{ id: 1, kind: "processing", name: "Washed", family: null }],
  bags: [{ id: 1, name: "Worka", state: "open", amount_g: 250, roaster_id: 1, origin_id: 1 }],
  freezes: [{ id: 1, bag_id: 1, started_on: "2026-12-10", ended_on: "2026-12-12", state_before: "open", mode: "bag" }],
  bag_notes: [{ id: 1, bag_id: 1, body: "Sweet and floral", created_at: "2026-12-15T10:00:00.000Z" }],
  orders: [{ id: 1, ordered_on: "2026-12-01", total_cents: 2400 }],
  settings: { weekly_grams: 250 },
};

function makeFile(name: string, content: string): File {
  const file = new File([content], name, { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => content });
  return file;
}

beforeEach(() => {
  mockWithRecentSignIn.mockClear();
  mockWithRecentSignIn.mockImplementation((work: () => unknown) => work());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RestoreBackup.svelte", () => {
  it("validates uploaded files and shows inline error for invalid JSON or unsupported version", async () => {
    render(RestoreBackup);

    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;

    await fireEvent.change(input, { target: { files: [makeFile("broken.json", "{not-json")] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't read this file as JSON."));

    await fireEvent.change(input, {
      target: { files: [makeFile("v2.json", JSON.stringify({ format: "offroast", version: 2, bags: [] }))] },
    });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("version (2) isn't supported"));
  });

  const PLAN = {
    bags: {
      new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }],
      changed: [
        {
          id: 2,
          title: "Kamwangi",
          detail: "250g",
          differences: [{ label: "State", yours: "Open", backup: "Finished" }],
        },
      ],
      notes: [],
      same: 3,
    },
    orders: { new: [{ id: 9, title: "Sey", detail: "Dec 1, 2026, $24.00" }], same: 0 },
    subscriptions: { new: [], same: 0 },
    settings: [],
    lists: [{ label: "Roasters", names: ["Sey"] }],
    problems: [],
  };

  it("lists every change and applies only what's chosen", async () => {
    const summary = {
      mode: "merge",
      updated: 1,
      added: { bags: 1, roasters: 1, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0, settings: 0 },
      skipped: { bags: 3, roasters: 0, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0 },
    };
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        return Response.json(body.preview ? { ok: true, plan: PLAN, reviewed: "abc" } : { ok: true, summary });
      }),
    );
    const onRestored = vi.fn();
    render(RestoreBackup, { props: { onRestored } });

    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByText("1 bag, 1 roaster, 1 origin, 1 tag, 1 freeze, 1 note, 1 order, Settings included");
    await fireEvent.click(screen.getByRole("button", { name: "Review changes" }));

    await screen.findByText("Merging will add 2 items. Nothing is deleted.");
    await fireEvent.click(screen.getByRole("radio", { name: "Use backup" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /Dec 1, 2026/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("updates to 1 bag"));
    expect(bodies[1]).toMatchObject({
      mode: "merge",
      reviewed: "abc",
      choices: { update: [2], skip: { orders: [9] } },
    });
    expect(mockWithRecentSignIn).not.toHaveBeenCalled();
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it("requires explicit confirmation and step-up authentication for Replace mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          summary: {
            mode: "replace",
            added: { bags: 1, roasters: 1, origins: 1, tags: 1, freezes: 1, notes: 1, orders: 1, settings: 1 },
            skipped: { bags: 0, roasters: 0, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(RestoreBackup);

    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
    await fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });

    await screen.findByText("offroast-2026-12-28.json");
    await fireEvent.click(screen.getByRole("radio", { name: /Replace account data/i }));

    const restoreBtn = screen.getByRole("button", { name: "Restore backup" }) as HTMLButtonElement;
    expect(restoreBtn.disabled).toBe(true);

    await fireEvent.click(screen.getByRole("checkbox", { name: /I understand this will replace/i }));
    expect(restoreBtn.disabled).toBe(false);

    await fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(mockWithRecentSignIn).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status").textContent).toContain("Replaced your account data");
    });
  });
});
