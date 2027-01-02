import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import RestoreBackup from "../../src/components/RestoreBackup.svelte";
import RestoreReview from "../../src/components/RestoreReview.svelte";
import { NETWORK_ERROR } from "../../src/lib/client";
import { registerConfirm } from "../../src/lib/confirm-identity.svelte";
import { focusableElements } from "../../src/lib/focus-element";
import { MAX_BACKUP_BYTES } from "../../src/shared/backup-preview";
import type { RestoreChoices, RestorePlan } from "../../src/shared/restore-plan";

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
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 0,
        subscriptions: 0,
        sellers: 0,
        settings: 1,
      },
      skipped: {
        bags: 3,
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
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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

  it("refreshes the review and shows the server message on 409 REVIEW_STALE", async () => {
    const refreshedPlan: RestorePlan = {
      ...PLAN,
      bags: {
        ...PLAN.bags,
        new: [
          { id: 1, title: "Worka", detail: "Sey, 250g" },
          { id: 3, title: "Gatta", detail: "Sey, 250g" },
        ],
      },
    };
    const summary = {
      updated: 0,
      added: {
        bags: 2,
        roasters: 0,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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
    let previewCalls = 0;
    let mergeCalls = 0;
    const mergeBodies: Record<string, unknown>[] = [];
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
        mergeBodies.push(body);
        if (mergeCalls === 1) {
          return Response.json(
            { code: "REVIEW_STALE", error: "Your account changed while you were reviewing this backup." },
            { status: 409 },
          );
        }
        return Response.json({ ok: true, summary });
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await screen.findByRole("heading", { name: "Merging will add 2 bags and 1 order." });
    expect(previewCalls).toBe(2);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Your account changed while you were reviewing"),
    );
    expect(
      screen.getByText("Your account changed while you were reviewing this backup.", { selector: ".note-error" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Merge 3 changes" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Restored 2 bags and 1 order."));
    expect(mergeBodies.map((b) => b.reviewed)).toEqual(["rev-1", "rev-2"]);
  });

  it("clears review state and returns focus to the choose-file button when leaving review", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, plan: PLAN, reviewed: "abc" })),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

    await fireEvent.click(screen.getByRole("button", { name: "Back" }));

    const chooseButton = await screen.findByRole("button", { name: "Choose JSON file" });
    await waitFor(() => expect(document.activeElement).toBe(chooseButton));
    expect(screen.queryByRole("heading", { name: /Merging will/ })).toBeNull();
  });

  it("rejects files over MAX_BACKUP_BYTES and surfaces file.text() read failures without calling fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;

    const oversized = makeFile("huge.json", "{}");
    Object.defineProperty(oversized, "size", { value: MAX_BACKUP_BYTES + 1 });
    await fireEvent.change(input, { target: { files: [oversized] } });
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("This backup file is too large (maximum 5 MB)."),
    );

    const unreadable = new File(["{}"], "unreadable.json", { type: "application/json" });
    Object.defineProperty(unreadable, "text", {
      value: async () => {
        throw new Error("disk read failed");
      },
    });
    await fireEvent.change(input, { target: { files: [unreadable] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't read the selected file."));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps 400, 413, 429, 500, malformed JSON, and network errors from postRestore()", async () => {
    const responses: Array<() => Promise<Response>> = [
      async () => Response.json({ error: "Backup is missing bags." }, { status: 400 }),
      async () => new Response("", { status: 400 }),
      async () => new Response("", { status: 413 }),
      async () =>
        Response.json(
          { code: "TOO_MANY_REQUESTS", error: "That's a lot of changes at once. Try again in an hour." },
          { status: 429 },
        ),
      async () => new Response("Internal error", { status: 500 }),
      async () => Response.json({ ok: true }, { status: 200 }),
      async () => new Response("not-json", { status: 200 }),
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    let idx = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => responses[idx++]()),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
    const upload = () =>
      fireEvent.change(input, {
        target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
      });

    const expectedMessages = [
      "Backup is missing bags.",
      "This backup file couldn't be restored.",
      "This backup file is too large (maximum 5 MB).",
      "That's a lot of changes at once. Try again in an hour.",
      "Couldn't restore your backup right now. Try again in a moment.",
      "Couldn't restore your backup right now. Try again in a moment.",
      "Couldn't restore your backup right now. Try again in a moment.",
      NETWORK_ERROR,
    ];

    for (const expected of expectedMessages) {
      await upload();
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(expected));
    }
  });

  it("formats zero-change completion messages for skippedTotal > 0 and skippedTotal === 0", async () => {
    const emptyCounts = {
      bags: 0,
      roasters: 0,
      origins: 0,
      tags: 0,
      freezes: 0,
      notes: 0,
      orders: 0,
      subscriptions: 0,
      sellers: 0,
      settings: 0,
    };
    const zeroSkipped = {
      bags: 0,
      roasters: 0,
      origins: 0,
      tags: 0,
      freezes: 0,
      notes: 0,
      orders: 0,
      subscriptions: 0,
      sellers: 0,
    };
    const summaries = [
      { updated: 0, added: emptyCounts, skipped: { ...zeroSkipped, bags: 2 } },
      { updated: 0, added: emptyCounts, skipped: zeroSkipped },
    ];
    let applyCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) return Response.json({ ok: true, plan: PLAN, reviewed: "abc" });
        return Response.json({ ok: true, summary: summaries[applyCount++] });
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;

    await fireEvent.change(input, {
      target: { files: [makeFile("first.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Everything in this backup is already in your account. Nothing new was added.",
      ),
    );
    const viewLink = screen.getByRole("link", { name: "View your bags" });
    await waitFor(() => expect(document.activeElement).toBe(viewLink));

    await fireEvent.change(input, {
      target: { files: [makeFile("second.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Backup restored."));
  });

  it("reports restored subscriptions and sellers instead of claiming nothing new was added", async () => {
    const summary = {
      updated: 0,
      added: {
        bags: 0,
        roasters: 0,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 0,
        subscriptions: 2,
        sellers: 1,
        settings: 0,
      },
      skipped: {
        bags: 1,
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
        return Response.json(body.preview ? { ok: true, plan: PLAN, reviewed: "abc" } : { ok: true, summary });
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("subs.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Restored 2 subscriptions and 1 seller. Everything else was left as it was.",
      ),
    );
  });

  it("renders string messages instead of [object Object] on nested 500 error envelopes during preview and merge", async () => {
    let previewCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          previewCalls += 1;
          if (previewCalls === 1) {
            return Response.json(
              { error: { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong. Try again in a moment." } },
              { status: 500 },
            );
          }
          return Response.json({ ok: true, plan: PLAN, reviewed: "abc" });
        }
        return Response.json(
          { error: { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong. Try again in a moment." } },
          { status: 500 },
        );
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;

    // Preview 500 object payload renders cleanly in RestoreBackup and LiveStatus.
    await fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again in a moment."),
    );
    expect(document.body.textContent).not.toContain("[object Object]");

    // Merge 500 object payload renders cleanly in RestoreReview and LiveStatus.
    await fireEvent.change(input, {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again in a moment."),
    );
    expect(screen.getByText("Something went wrong. Try again in a moment.", { selector: ".note-error" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("[object Object]");
  });

  it("shows a session-expired message on 401 and avoids step-up confirmation on 403 ACCOUNT_DELETING", async () => {
    const responses: Array<() => Response> = [
      () =>
        Response.json(
          { error: { code: "UNAUTHORIZED", message: "Your session expired. Sign in again." } },
          { status: 401 },
        ),
      () => new Response("Unauthorized", { status: 401 }),
      () => Response.json({ ok: true, plan: PLAN, reviewed: "abc" }),
      () =>
        Response.json(
          { error: { code: "ACCOUNT_DELETING", message: "This account is being deleted." } },
          { status: 403 },
        ),
    ];
    let idx = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responses[idx++]()),
    );

    const ask = vi.fn(async () => true);
    const unregister = registerConfirm(ask);
    try {
      render(RestoreBackup);
      await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      const input = screen.getByLabelText("Backup JSON file") as HTMLInputElement;
      const upload = () =>
        fireEvent.change(input, {
          target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
        });

      await upload();
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Your session expired. Sign in again."));

      await upload();
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Your session expired. Sign in again."));

      // Preview succeeds, then merge returns 403 ACCOUNT_DELETING: should show notice and NOT open confirmation dialog.
      await upload();
      await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
      await fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));

      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This account is being deleted."));
      expect(ask).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("preserves review choices and expanded sections across drawer collapse and shows a collapsed review cue", async () => {
    const richPlan: RestorePlan = {
      bags: {
        new: Array.from({ length: 7 }, (_, i) => ({
          id: i + 10,
          title: `New Bag ${i + 1}`,
          detail: "Sey, 250g",
        })),
        changed: Array.from({ length: 4 }, (_, i) => ({
          id: i + 1,
          title: `Changed Bag ${i + 1}`,
          detail: "250g",
          differences: [{ label: "State", yours: "Open", backup: "Finished" }],
        })),
        notes: [],
        same: 0,
      },
      orders: { new: [{ id: 9, title: "Sey", detail: "Dec 1, 2026, $24.00" }], same: 0 },
      subscriptions: { new: [], same: 0 },
      settings: [{ key: "weekly_grams", label: "Coffee a week", yours: "200g", backup: "300g", take: false }],
      lists: [],
      problems: [],
    };
    const summary = {
      updated: 1,
      added: {
        bags: 6,
        roasters: 0,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 0,
        subscriptions: 0,
        sellers: 0,
        settings: 1,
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
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        return Response.json(body.preview ? { ok: true, plan: richPlan, reviewed: "rev-rich" } : { ok: true, summary });
      }),
    );

    const { container } = render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 7 bags and 1 order." });

    // Expand changed bags and choose backup for Changed Bag 4.
    await fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    const changedBag4Group = screen.getByRole("radiogroup", { name: "Which version of Changed Bag 4" });
    await fireEvent.click(within(changedBag4Group).getByRole("radio", { name: "Use backup" }));

    // Expand New bags, reveal all 7, and uncheck New Bag 7.
    await fireEvent.click(screen.getByRole("button", { name: "Show new bags" }));
    await fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /New Bag 7/ }));

    // Expand New orders and uncheck the order.
    await fireEvent.click(screen.getByRole("button", { name: "Show new orders" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /Dec 1, 2026/ }));

    // Expand Settings and choose backup value.
    await fireEvent.click(screen.getByRole("button", { name: "Review settings" }));
    await fireEvent.click(screen.getByRole("radio", { name: "Use 300g" }));

    // Collapse the drawer and verify the collapsed status cue.
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(container.querySelector("#restore-drawer")).toBeNull();
    expect(screen.getByText(/Review in progress for offroast-2026-12-28\.json/)).toBeTruthy();
    const resumeBtn = screen.getByRole("button", { name: "Resume review" });
    expect(resumeBtn.getAttribute("aria-expanded")).toBe("false");

    // Reopen the drawer and verify every choice and expanded section stayed intact.
    await fireEvent.click(resumeBtn);
    expect(container.querySelectorAll('[data-list="changed"] > li')).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Show all 4" })).toBeNull();
    expect(
      (
        within(screen.getByRole("radiogroup", { name: "Which version of Changed Bag 4" })).getByRole("radio", {
          name: "Use backup",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

    expect(container.querySelectorAll('[data-list="bags"] > li')).toHaveLength(7);
    expect(screen.queryByRole("button", { name: "Show all 7" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: /New Bag 7/ }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: /Dec 1, 2026/ }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("radio", { name: "Use 300g" }) as HTMLInputElement).checked).toBe(true);

    // Merging sends the exact preserved RestoreChoices payload.
    await fireEvent.click(screen.getByRole("button", { name: "Merge 8 changes" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("updated 1 bag"));
    expect(bodies[1]).toMatchObject({
      reviewed: "rev-rich",
      choices: {
        update: [4],
        skip: { bags: [16], orders: [9], subscriptions: [], notes: [] },
        settings: { weekly_grams: true },
      },
    });
  });

  it("disables the drawer toggle while previewing or merging so progress, errors, and completion stay visible", async () => {
    const summary = {
      updated: 0,
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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
    let resolvePreview!: (res: Response) => void;
    let resolveMerge!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          return new Promise<Response>((resolve) => {
            resolvePreview = resolve;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveMerge = resolve;
        });
      }),
    );

    const { container } = render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const closeBtn = screen.getByRole("button", { name: "Close" }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(false);

    // During loadReview(), toggle button is disabled and clicking it does not collapse the drawer.
    const changePromise = fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() => expect(closeBtn.getAttribute("aria-disabled")).toBe("true"));
    await fireEvent.click(closeBtn);
    expect(container.querySelector("#restore-drawer")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Reading…" })).toBeTruthy();

    resolvePreview(Response.json({ ok: true, plan: PLAN, reviewed: "abc" }));
    await changePromise;
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    expect(closeBtn.getAttribute("aria-disabled")).toBeNull();

    // During mergeReviewed(), toggle button is disabled so "Merging…" and inline errors stay visible.
    const firstMerge = fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    await waitFor(() => expect(closeBtn.getAttribute("aria-disabled")).toBe("true"));
    await fireEvent.click(closeBtn);
    expect(container.querySelector("#restore-drawer")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Merging…" })).toBeTruthy();

    resolveMerge(Response.json({ error: "Merge failed temporarily." }, { status: 500 }));
    await firstMerge;
    await waitFor(() => expect(closeBtn.getAttribute("aria-disabled")).toBeNull());
    expect(screen.getByText("Merge failed temporarily.", { selector: ".note-error" })).toBeTruthy();

    // Retry merge and confirm completion banner stays visible.
    const secondMerge = fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    await waitFor(() => expect(closeBtn.getAttribute("aria-disabled")).toBe("true"));
    resolveMerge(Response.json({ ok: true, summary }));
    await secondMerge;
    await waitFor(() => expect(closeBtn.getAttribute("aria-disabled")).toBeNull());
    expect(screen.getByRole("link", { name: "View your bags" })).toBeTruthy();
  });

  it("guards page unload and in-app navigation while busy or reviewing and releases after Back or completion", async () => {
    const summary = {
      updated: 0,
      added: {
        bags: 1,
        roasters: 1,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 1,
        subscriptions: 0,
        sellers: 0,
        settings: 0,
      },
      skipped: {
        bags: 3,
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
    const isGuarded = () => {
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      const leave = new Event("offroast:before-leave", { cancelable: true });
      window.dispatchEvent(leave);
      return { unload: unload.defaultPrevented, leave: leave.defaultPrevented };
    };

    let resolvePreview!: (res: Response) => void;
    let resolveMerge!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          return new Promise<Response>((resolve) => {
            resolvePreview = resolve;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveMerge = resolve;
        });
      }),
    );

    render(RestoreBackup);
    expect(isGuarded()).toEqual({ unload: false, leave: false });

    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(isGuarded()).toEqual({ unload: false, leave: false });

    // Guard activates while preview is loading (busy=true).
    const firstUpload = fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() => expect(isGuarded()).toEqual({ unload: true, leave: true }));

    // Guard stays active when review is loaded, even after collapsing the drawer.
    resolvePreview(Response.json({ ok: true, plan: PLAN, reviewed: "rev-1" }));
    await firstUpload;
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });
    expect(isGuarded()).toEqual({ unload: true, leave: true });

    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(isGuarded()).toEqual({ unload: true, leave: true });

    // Reopen and click Back -> releases guard and restores default collapsed label.
    await fireEvent.click(screen.getByRole("button", { name: "Resume review" }));
    await fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(isGuarded()).toEqual({ unload: false, leave: false });
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Restore" })).toBeTruthy();

    // Load again, merge, and verify guard stays active during merge and releases on completion.
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const secondUpload = fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await waitFor(() => expect(isGuarded()).toEqual({ unload: true, leave: true }));
    resolvePreview(Response.json({ ok: true, plan: PLAN, reviewed: "rev-2" }));
    await secondUpload;
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

    const mergePromise = fireEvent.click(screen.getByRole("button", { name: "Merge 2 changes" }));
    await waitFor(() => expect(isGuarded()).toEqual({ unload: true, leave: true }));
    resolveMerge(Response.json({ ok: true, summary }));
    await mergePromise;
    await screen.findByRole("link", { name: "View your bags" });
    expect(isGuarded()).toEqual({ unload: false, leave: false });
  });

  it("resets lifted draft state cleanly when REVIEW_STALE reloads the plan", async () => {
    let previewCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (body.preview) {
          previewCalls += 1;
          return Response.json({ ok: true, plan: PLAN, reviewed: `rev-${previewCalls}` });
        }
        return Response.json(
          { code: "REVIEW_STALE", error: "Your account changed while you were reviewing. Check the updated list." },
          { status: 409 },
        );
      }),
    );

    render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag and 1 order." });

    // Customize conflict radio, open orders group and skip order, open settings and choose backup value.
    await fireEvent.click(screen.getByRole("radio", { name: "Use backup" }));
    await fireEvent.click(screen.getByRole("button", { name: "Show new orders" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /Dec 1, 2026/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Review settings" }));
    await fireEvent.click(screen.getByRole("radio", { name: "Use 300g" }));

    // Trigger REVIEW_STALE reload and verify draft state resets to defaults while keeping drawer open with error.
    await fireEvent.click(screen.getByRole("button", { name: "Merge 3 changes" }));
    await waitFor(() =>
      expect(
        screen.getByText("Your account changed while you were reviewing. Check the updated list.", {
          selector: ".note-error",
        }),
      ).toBeTruthy(),
    );
    expect((screen.getByRole("radio", { name: "Keep mine" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: /Dec 1, 2026/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Use 300g" })).toBeNull();
    expect(screen.getByText("1 setting differs, keeping yours")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge 2 changes" })).toBeTruthy();
  });
});

function makeEmptyPlan(overrides: Partial<RestorePlan> = {}): RestorePlan {
  return {
    bags: { new: [], changed: [], notes: [], same: 0 },
    orders: { new: [], same: 0 },
    subscriptions: { new: [], same: 0 },
    settings: [],
    lists: [],
    problems: [],
    ...overrides,
  };
}

describe("RestoreReview.svelte", () => {
  it("supports setAll() group checkboxes, indeterminate state, and skip serialization for all four item kinds", async () => {
    const plan = makeEmptyPlan({
      bags: {
        new: [
          { id: 11, title: "Worka", detail: "Sey, 250g" },
          { id: 12, title: "Bensa", detail: "Sey, 250g" },
        ],
        changed: [],
        notes: [
          { id: 21, title: "Kamwangi", detail: "250g", notes: ["Blackcurrant"] },
          { id: 22, title: "Karimikui", detail: "250g", notes: ["Grapefruit"] },
        ],
        same: 0,
      },
      orders: {
        new: [
          { id: 31, title: "Sey", detail: "Dec 1, 2026, $24.00" },
          { id: 32, title: "La Cabra", detail: "Dec 5, 2026, $28.00" },
        ],
        same: 0,
      },
      subscriptions: {
        new: [
          { id: 41, title: "Sey Monthly", detail: "2 bags" },
          { id: 42, title: "Fellow Drops", detail: "1 bag" },
        ],
        same: 0,
      },
    });
    const onMerge = vi.fn<(choices: RestoreChoices) => void>();

    render(RestoreReview, {
      props: { plan, busy: false, error: "", onMerge, onBack: vi.fn() },
    });

    const groups = [
      { label: /New bags/, showName: "Show new bags", firstItem: /Worka/, secondItem: /Bensa/ },
      {
        label: /Notes on your bags/,
        showName: "Show notes on your bags",
        firstItem: /Kamwangi/,
        secondItem: /Karimikui/,
      },
      { label: /New orders/, showName: "Show new orders", firstItem: /Dec 1, 2026/, secondItem: /Dec 5, 2026/ },
      {
        label: /New subscriptions/,
        showName: "Show new subscriptions",
        firstItem: /Sey Monthly/,
        secondItem: /Fellow Drops/,
      },
    ];

    for (const group of groups) {
      const groupCheckbox = screen.getByRole("checkbox", { name: group.label }) as HTMLInputElement;
      expect(groupCheckbox.checked).toBe(true);
      expect(groupCheckbox.indeterminate).toBe(false);

      // Expand group and uncheck one item -> indeterminate state.
      await fireEvent.click(screen.getByRole("button", { name: group.showName }));
      await fireEvent.click(screen.getByRole("checkbox", { name: group.firstItem }));
      expect(groupCheckbox.checked).toBe(false);
      expect(groupCheckbox.indeterminate).toBe(true);

      // Clicking indeterminate group checkbox selects all (setAll(..., true)).
      await fireEvent.click(groupCheckbox);
      expect(groupCheckbox.checked).toBe(true);
      expect(groupCheckbox.indeterminate).toBe(false);

      // Clicking checked group checkbox skips all (setAll(..., false)).
      await fireEvent.click(groupCheckbox);
      expect(groupCheckbox.checked).toBe(false);
      expect(groupCheckbox.indeterminate).toBe(false);

      // Re-check only the second item so the first item stays skipped for merge verification.
      await fireEvent.click(screen.getByRole("checkbox", { name: group.secondItem }));
      expect(groupCheckbox.indeterminate).toBe(true);
    }

    await fireEvent.click(screen.getByRole("button", { name: "Merge 4 changes" }));
    expect(onMerge).toHaveBeenCalledTimes(1);
    expect(onMerge).toHaveBeenCalledWith({
      skip: { bags: [11], orders: [31], subscriptions: [41], notes: [21] },
      update: [],
      settings: {},
    });
  });

  it("applies bulk controls for changed bags and settings", async () => {
    const plan = makeEmptyPlan({
      bags: {
        new: [],
        changed: [
          {
            id: 101,
            title: "Kamwangi",
            detail: "250g",
            differences: [{ label: "State", yours: "Open", backup: "Finished" }],
          },
          {
            id: 102,
            title: "Worka",
            detail: "250g",
            differences: [{ label: "Amount", yours: "200g", backup: "250g" }],
          },
        ],
        notes: [],
        same: 0,
      },
      settings: [
        { key: "weekly_grams", label: "Coffee a week", yours: "200g", backup: "300g", take: false },
        { key: "price_tracking", label: "Price tracking", yours: "Off", backup: "On", take: false },
      ],
    });
    const onMerge = vi.fn<(choices: RestoreChoices) => void>();

    render(RestoreReview, {
      props: { plan, busy: false, error: "", onMerge, onBack: vi.fn() },
    });

    const changedSection = screen.getByRole("region", { name: /Different from yours/ });
    await fireEvent.click(within(changedSection).getByRole("button", { name: "Use backup for all" }));
    expect(screen.getByText(/overwrites its tasting notes and freeze history/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge 2 changes" })).toBeTruthy();

    await fireEvent.click(within(changedSection).getByRole("button", { name: "Keep all mine" }));
    expect(screen.getByRole("heading", { name: "Nothing is selected." })).toBeTruthy();

    await fireEvent.click(within(changedSection).getByRole("button", { name: "Use backup for all" }));

    const settingsSection = screen.getByRole("region", { name: "Settings" });
    expect(within(settingsSection).getByText("2 settings differ, keeping yours")).toBeTruthy();
    await fireEvent.click(within(settingsSection).getByRole("button", { name: "Review settings" }));

    await fireEvent.click(within(settingsSection).getByRole("button", { name: "Use backup for all" }));
    expect(within(settingsSection).getByText("2 settings will use backup")).toBeTruthy();

    await fireEvent.click(within(settingsSection).getByRole("button", { name: "Keep all mine" }));
    expect(within(settingsSection).getByText("2 settings differ, keeping yours")).toBeTruthy();

    await fireEvent.click(within(settingsSection).getByRole("radio", { name: "Use 300g" }));
    expect(within(settingsSection).getByText("1 of 2 using backup")).toBeTruthy();

    await fireEvent.click(within(settingsSection).getByRole("button", { name: "Use backup for all" }));
    await fireEvent.click(screen.getByRole("button", { name: "Merge 4 changes" }));

    expect(onMerge).toHaveBeenCalledWith({
      skip: { bags: [], orders: [], subscriptions: [], notes: [] },
      update: [101, 102],
      settings: { weekly_grams: true, price_tracking: true },
    });
  });

  it("handles nothingNew, listsOnly, and deselected-all summary states and merge button enablement", async () => {
    const { rerender } = render(RestoreReview, {
      props: {
        plan: makeEmptyPlan({ bags: { new: [], changed: [], notes: [], same: 2 } }),
        busy: false,
        error: "",
        onMerge: vi.fn(),
        onBack: vi.fn(),
      },
    });
    expect(screen.getByRole("heading", { name: "Your account already has everything in this file." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Merge/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();

    // listsOnly via Roasters when bags.new is empty
    await rerender({
      plan: makeEmptyPlan({ lists: [{ label: "Roasters", names: ["Sey", "La Cabra"] }] }),
      busy: false,
      error: "",
      onMerge: vi.fn(),
      onBack: vi.fn(),
    });
    expect(screen.getByRole("heading", { name: "Merging will add the new names below." })).toBeTruthy();
    expect(screen.getByText("No bag or note is deleted.")).toBeTruthy();
    const roasterMergeBtn = screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement;
    expect(roasterMergeBtn.disabled).toBe(false);

    // listsOnly via Sellers when orders.new and subscriptions.new are empty
    await rerender({
      plan: makeEmptyPlan({ lists: [{ label: "Sellers", names: ["Fellow Drops"] }] }),
      busy: false,
      error: "",
      onMerge: vi.fn(),
      onBack: vi.fn(),
    });
    expect(screen.getByRole("heading", { name: "Merging will add the new names below." })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement).disabled).toBe(false);

    // Roasters tied to bags.new: unchecking all bags leaves nothing selected and disables Merge
    await rerender({
      plan: makeEmptyPlan({
        bags: { new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }], changed: [], notes: [], same: 0 },
        lists: [{ label: "Roasters", names: ["Sey"] }],
      }),
      busy: false,
      error: "",
      onMerge: vi.fn(),
      onBack: vi.fn(),
    });
    await fireEvent.click(screen.getByRole("checkbox", { name: /New bags/ }));
    expect(screen.getByRole("heading", { name: "Nothing is selected." })).toBeTruthy();
    expect(screen.getByText("Choose what to take from the backup.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("paginates >3 changed bags and >6 new items and moves focus to the first newly revealed input", async () => {
    const plan = makeEmptyPlan({
      bags: {
        changed: Array.from({ length: 4 }, (_, i) => ({
          id: i + 1,
          title: `Changed Bag ${i + 1}`,
          detail: "250g",
          differences: [{ label: "State", yours: "Open", backup: "Finished" }],
        })),
        new: Array.from({ length: 7 }, (_, i) => ({
          id: i + 10,
          title: `New Bag ${i + 1}`,
          detail: "250g",
        })),
        notes: [],
        same: 0,
      },
    });

    const { container } = render(RestoreReview, {
      props: { plan, busy: false, error: "", onMerge: vi.fn(), onBack: vi.fn() },
    });

    expect(container.querySelectorAll('[data-list="changed"] > li')).toHaveLength(3);
    await fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    expect(container.querySelectorAll('[data-list="changed"] > li')).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Show all 4" })).toBeNull();
    const fourthChangedInput = container.querySelector('[data-list="changed"] > li:nth-child(4) input');
    expect(fourthChangedInput).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(fourthChangedInput));

    await fireEvent.click(screen.getByRole("button", { name: "Show new bags" }));
    expect(container.querySelectorAll('[data-list="bags"] > li')).toHaveLength(6);
    await fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(container.querySelectorAll('[data-list="bags"] > li')).toHaveLength(7);
    expect(screen.queryByRole("button", { name: "Show all 7" })).toBeNull();
    const seventhNewInput = container.querySelector('[data-list="bags"] > li:nth-child(7) input');
    expect(seventhNewInput).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(seventhNewInput));
  });

  it("renders plan.problems warnings and returns focus to the merge button on error", async () => {
    const plan = makeEmptyPlan({
      bags: { new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }], changed: [], notes: [], same: 0 },
      problems: [{ title: "Worka", reason: "Its photo is no longer stored, so it’s added without one." }],
    });

    const { rerender } = render(RestoreReview, {
      props: { plan, busy: true, error: "", onMerge: vi.fn(), onBack: vi.fn() },
    });

    expect(screen.getByText("Worka:")).toBeTruthy();
    expect(screen.getByText(/Its photo is no longer stored/)).toBeTruthy();

    await rerender({
      plan,
      busy: false,
      error: "Couldn't restore your backup right now. Try again in a moment.",
      onMerge: vi.fn(),
      onBack: vi.fn(),
    });

    expect(screen.getByText("Couldn't restore your backup right now. Try again in a moment.")).toBeTruthy();
    const mergeButton = screen.getByRole("button", { name: "Merge 1 change" });
    await waitFor(() => expect(document.activeElement).toBe(mergeButton));
  });

  it("keeps Merge enabled when all new bags are unchecked if standalone list names remain", async () => {
    const plan = makeEmptyPlan({
      bags: { new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }], changed: [], notes: [], same: 0 },
      lists: [{ label: "Roasters", names: ["Sey", "La Cabra"], standalone: ["La Cabra"] }],
    });
    const onMerge = vi.fn();

    render(RestoreReview, {
      props: { plan, busy: false, error: "", onMerge, onBack: vi.fn() },
    });

    await fireEvent.click(screen.getByRole("checkbox", { name: /New bags/ }));
    expect(screen.getByRole("heading", { name: "Merging will add the new names below." })).toBeTruthy();
    const mergeButton = screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement;
    expect(mergeButton.disabled).toBe(false);
    await fireEvent.click(mergeButton);
    expect(onMerge).toHaveBeenCalledTimes(1);
  });

  it("includes selected settings in the sticky footer tally and displays decaf % and rest window ranges", async () => {
    const plan = makeEmptyPlan({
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
        same: 0,
      },
      settings: [
        { key: "rest_decaf", label: "Decaf rest", yours: "25%", backup: "10%", take: false },
        {
          key: "rest_windows",
          label: "Rest window lengths",
          yours: "Light: ready 21d, peak 35–56d",
          backup: "Light: ready 14d, peak 21–42d",
          take: false,
        },
      ],
    });

    render(RestoreReview, {
      props: { plan, busy: false, error: "", onMerge: vi.fn(), onBack: vi.fn() },
    });

    // Initially: 1 add, 0 overwrites, 1 kept, 0 settings -> Merge 1 change
    expect(screen.getByText(/Adds 1,/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge 1 change" })).toBeTruthy();

    // Expand settings, verify % unit and day ranges, and select both settings
    await fireEvent.click(screen.getByRole("button", { name: "Review settings" }));
    expect(screen.getByRole("radio", { name: "Keep 25%" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Use 10%" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Keep Light: ready 21d, peak 35–56d" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Use Light: ready 14d, peak 21–42d" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("radio", { name: "Use 10%" }));
    expect(screen.getByText(/changes 1 setting/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge 2 changes" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("radio", { name: "Use Light: ready 14d, peak 21–42d" }));
    expect(screen.getByText(/changes 2 settings/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge 3 changes" })).toBeTruthy();
  });

  it("pairs Back and Merge in a shared action wrapper and rounds the bottom corners of the drawer and sticky bar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          plan: makeEmptyPlan({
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
              same: 0,
            },
          }),
          reviewed: "abc",
        }),
      ),
    );

    const { container } = render(RestoreBackup);
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    const drawer = container.querySelector<HTMLElement>("#restore-drawer");
    expect(drawer).not.toBeNull();
    expect(drawer?.classList.contains("rounded-b-md")).toBe(true);

    await fireEvent.change(screen.getByLabelText("Backup JSON file"), {
      target: { files: [makeFile("offroast-2026-12-28.json", JSON.stringify(VALID_BACKUP))] },
    });
    await screen.findByRole("heading", { name: "Merging will add 1 bag." });

    const actionsBar = container.querySelector<HTMLElement>("[data-form-actions]");
    expect(actionsBar).not.toBeNull();
    expect(actionsBar?.classList.contains("rounded-b-md")).toBe(true);

    const tally = screen.getByText(/Adds 1,/);
    const backBtn = screen.getByRole("button", { name: "Back" });
    const mergeBtn = screen.getByRole("button", { name: "Merge 1 change" });

    expect(backBtn.parentElement).toBe(mergeBtn.parentElement);
    const buttonGroup = backBtn.parentElement as HTMLElement;
    expect(buttonGroup).not.toBe(tally.parentElement);
    expect(buttonGroup.contains(tally)).toBe(false);
    expect(actionsBar?.contains(buttonGroup)).toBe(true);
    expect(buttonGroup.classList.contains("flex")).toBe(true);
    expect(buttonGroup.classList.contains("flex-wrap")).toBe(true);
    expect(buttonGroup.classList.contains("justify-end")).toBe(true);

    const outerRow = tally.parentElement as HTMLElement;
    expect(outerRow.contains(buttonGroup)).toBe(true);
    expect(outerRow.classList.contains("gap-x-3")).toBe(true);
    expect(outerRow.classList.contains("gap-y-2")).toBe(true);
  });

  it("keeps the button wrapper right-aligned when there are no changed bags or nothing new", async () => {
    const { container, rerender } = render(RestoreReview, {
      props: {
        plan: makeEmptyPlan({
          bags: { new: [{ id: 1, title: "Worka", detail: "Sey, 250g" }], changed: [], notes: [], same: 0 },
        }),
        busy: false,
        error: "",
        onMerge: vi.fn(),
        onBack: vi.fn(),
      },
    });

    const actionsBar = container.querySelector<HTMLElement>("[data-form-actions]");
    expect(actionsBar?.classList.contains("rounded-b-md")).toBe(true);
    const backBtn = screen.getByRole("button", { name: "Back" });
    const mergeBtn = screen.getByRole("button", { name: "Merge 1 change" });
    expect(backBtn.parentElement).toBe(mergeBtn.parentElement);
    expect(backBtn.parentElement?.classList.contains("justify-end")).toBe(true);

    await rerender({
      plan: makeEmptyPlan({ bags: { new: [], changed: [], notes: [], same: 2 } }),
      busy: false,
      error: "",
      onMerge: vi.fn(),
      onBack: vi.fn(),
    });
    const backOnly = screen.getByRole("button", { name: "Back" });
    expect(screen.queryByRole("button", { name: /Merge/ })).toBeNull();
    expect(backOnly.parentElement?.classList.contains("justify-end")).toBe(true);
  });
});
