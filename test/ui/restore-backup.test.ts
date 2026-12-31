import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import RestoreBackup from "../../src/components/RestoreBackup.svelte";
import { registerConfirm } from "../../src/lib/confirm-identity.svelte";
import { focusableElements } from "../../src/lib/focus-element";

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
    settings: [{ key: "weekly_grams", label: "Coffee a week", yours: "200g", backup: "300g", take: false }],
    lists: [{ label: "Roasters", names: ["Sey"] }],
    problems: [],
  };

  it("summarizes additions, surfaces conflicts up front, and applies only what's chosen", async () => {
    const summary = {
      updated: 1,
      added: { bags: 1, roasters: 1, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0, settings: 1 },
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
    const heading = await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    // Conflicts are surfaced immediately; additions and settings start collapsed.
    await fireEvent.click(screen.getByRole("radio", { name: "Use backup" }));
    expect(screen.getByText(/overwrites its tasting notes and freeze history/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Dec 1, 2026/ })).toBeNull();

    // Expand New orders to uncheck the individual order.
    await fireEvent.click(screen.getByRole("button", { name: "Show new orders" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /Dec 1, 2026/ }));

    // Expand Settings and choose the backup's value.
    await fireEvent.click(screen.getByRole("button", { name: "Review settings" }));
    await fireEvent.click(screen.getByRole("radio", { name: "Use 300g" }));

    await fireEvent.click(screen.getByRole("button", { name: "Merge 3 changes" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("updated 1 bag"));
    expect(bodies[1]).toMatchObject({
      reviewed: "abc",
      choices: { update: [2], skip: { orders: [9] }, settings: { weekly_grams: true } },
    });
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it("prompts for recent sign-in on 403 and retries merge after confirmation", async () => {
    const summary = {
      updated: 0,
      added: { bags: 1, roasters: 1, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 1, settings: 0 },
      skipped: { bags: 3, roasters: 0, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0 },
    };
    let mergeCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) return Response.json({ ok: true, plan: PLAN, reviewed: "abc" });
        mergeCalls += 1;
        if (mergeCalls === 1) {
          return Response.json({ code: "FORBIDDEN", error: "Sign in again to restore a backup." }, { status: 403 });
        }
        return Response.json({ ok: true, summary });
      }),
    );

    const ask = vi.fn(async () => true);
    const unregister = registerConfirm(ask);
    try {
      render(RestoreBackup);
      await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
        target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
      });
      await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

      await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

      await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Restored 1 bag"));
      expect(ask).toHaveBeenCalledTimes(1);
      expect(mergeCalls).toBe(2);
    } finally {
      unregister();
    }
  });

  it("keeps the file input hidden from tab order across drawer states and disables it while busy", async () => {
    const summary = {
      updated: 0,
      added: { bags: 1, roasters: 1, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 1, settings: 0 },
      skipped: { bags: 3, roasters: 0, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0 },
    };
    let resolvePreview!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          return new Promise<Response>((resolve) => {
            resolvePreview = resolve;
          });
        }
        return Promise.resolve(Response.json({ ok: true, summary }));
      }),
    );

    const { container } = render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    const drawer = container.querySelector<HTMLElement>("#restore-drawer");
    expect(drawer).not.toBeNull();
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
    expect(input.hidden).toBe(true);
    expect(focusableElements(drawer)).not.toContain(input);

    // Start preview so busy=true disables both input and trigger button.
    const changePromise = fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() => expect(input.disabled).toBe(true));
    expect((screen.getByRole("button", { name: "Reading…" }) as HTMLButtonElement).disabled).toBe(true);

    resolvePreview(Response.json({ ok: true, plan: PLAN, reviewed: "abc" }));
    await changePromise;
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    expect(input.hidden).toBe(true);
    expect(input.disabled).toBe(false);
    expect(focusableElements(drawer)).not.toContain(input);

    // Complete merge and verify completion state also excludes the hidden file input.
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    await screen.findByRole("button", { name: "Restore another" });
    expect(input.hidden).toBe(true);
    expect(focusableElements(drawer)).not.toContain(input);
  });

  it("restores focus to Choose JSON file after Restore another errors and failed previews", async () => {
    const summary = {
      updated: 0,
      added: { bags: 1, roasters: 1, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 1, settings: 0 },
      skipped: { bags: 3, roasters: 0, origins: 0, tags: 0, freezes: 0, notes: 0, orders: 0 },
    };
    let previewCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          previewCalls += 1;
          if (previewCalls === 1) return Response.json({ ok: true, plan: PLAN, reviewed: "abc" });
          return Response.json({ error: "Preview failed" }, { status: 500 });
        }
        return Response.json({ ok: true, summary });
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;

    // Complete an initial restore to enter the "Restore another" completion state.
    await fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    const restoreAnother = await screen.findByRole("button", { name: "Restore another" });
    restoreAnother.focus();

    // Selecting an invalid file from "Restore another" unmounts that button and restores focus to Choose JSON file.
    await fireEvent.change(input, { target: { files: [makeFile("broken.json", "{not-json")] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't read this file as JSON."));
    const chooseButton = screen.getByRole("button", { name: "Choose JSON file" });
    await waitFor(() => expect(document.activeElement).toBe(chooseButton));

    // A failed preview request disables Choose JSON file while loading and restores focus back to it on failure.
    await fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Preview failed"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose JSON file" })));
  });

  it("does not steal focus when the drawer is closed during a failed preview", async () => {
    let resolvePreview!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvePreview = resolve;
          }),
      ),
    );

    render(RestoreBackup);
    const outsideButton = document.createElement("button");
    outsideButton.textContent = "Outside";
    document.body.appendChild(outsideButton);
    try {
      await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
      const changePromise = fireEvent.change(input, {
        target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
      });
      await waitFor(() => expect(input.disabled).toBe(true));

      // Close the drawer and move focus elsewhere before the preview fails.
      await fireEvent.click(screen.getByRole("button", { name: "Close" }));
      outsideButton.focus();

      resolvePreview(Response.json({ error: "Preview failed" }, { status: 500 }));
      await changePromise;
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Preview failed"));
      expect(document.activeElement).toBe(outsideButton);
    } finally {
      outsideButton.remove();
    }
  });

  it("does not steal focus when focus moves outside an open drawer during a failed preview", async () => {
    let resolvePreview!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvePreview = resolve;
          }),
      ),
    );

    render(RestoreBackup);
    const outsideButton = document.createElement("button");
    outsideButton.textContent = "Outside";
    document.body.appendChild(outsideButton);
    try {
      await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
      const changePromise = fireEvent.change(input, {
        target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
      });
      await waitFor(() => expect(input.disabled).toBe(true));

      // Tab outside the open drawer before the preview fails.
      outsideButton.focus();

      resolvePreview(Response.json({ error: "Preview failed" }, { status: 500 }));
      await changePromise;
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Preview failed"));
      expect(document.activeElement).toBe(outsideButton);
    } finally {
      outsideButton.remove();
    }
  });

  it("keeps focus on the refreshed summary heading after REVIEW_STALE and returns focus to Merge on standard merge errors", async () => {
    const refreshedPlan = {
      ...PLAN,
      orders: { new: [], same: 1 },
    };
    let previewCalls = 0;
    let mergeCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          previewCalls += 1;
          return Response.json(
            previewCalls === 1
              ? { ok: true, plan: PLAN, reviewed: "rev-1" }
              : { ok: true, plan: refreshedPlan, reviewed: "rev-2" },
          );
        }
        mergeCalls += 1;
        if (mergeCalls === 1) {
          return Response.json(
            { code: "REVIEW_STALE", error: "Your account changed while you were reviewing. Check the updated list." },
            { status: 409 },
          );
        }
        return Response.json({ error: "Couldn't save your restore." }, { status: 500 });
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

    // REVIEW_STALE reloads the review and keeps focus on the refreshed summary heading.
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    const refreshedHeading = await screen.findByRole("heading", { name: "Merging will add 1 bag." });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Your account changed"));
    await waitFor(() => expect(document.activeElement).toBe(refreshedHeading));

    // A standard merge error after a busy transition returns focus to the Merge button.
    const mergeButton = screen.getByRole("button", { name: "Merge 1 change" });
    await fireEvent.click(mergeButton);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't save your restore."));
    await waitFor(() => expect(document.activeElement).toBe(mergeButton));
  });
});
