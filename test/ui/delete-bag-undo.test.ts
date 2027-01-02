import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteBag from "../../src/components/bags/DeleteBag.svelte";
import { NETWORK_ERROR } from "../../src/lib/client";
import { dismissToasts, flushQueuedToast, initToastHost } from "../../src/lib/toast";
import { actions } from "../helpers/astro-actions";

let disposeToast: (() => void) | undefined;

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = `<main id="main-content" tabindex="-1"></main><section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
  disposeToast = initToastHost();
});

afterEach(() => {
  cleanup();
  disposeToast?.();
  disposeToast = undefined;
  dismissToasts();
  sessionStorage.clear();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("DeleteBag restore undo toast", () => {
  it("explains immediate undo and 30-day Account settings recovery in helper copy", () => {
    render(DeleteBag, { props: { id: 12, title: "Colombia Pink Bourbon" } });
    expect(
      screen.getByText(
        "Removes this bag and its history. You can undo it right after, or restore it for 30 days in Settings, under Account.",
      ),
    ).toBeTruthy();
  });

  it("queues a bounded restore undo toast on delete, navigates to /all, and restores on Undo", async () => {
    actions.bags.delete = vi.fn().mockResolvedValue({ data: { ok: true, deletedId: 77 } });
    actions.bags.restore = vi.fn().mockResolvedValue({ data: { ok: true } });
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});

    render(DeleteBag, { props: { id: 12, title: "Colombia Pink Bourbon" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));

    await vi.waitFor(() => expect(actions.bags.delete).toHaveBeenCalledWith({ id: 12 }));
    expect(assign).toHaveBeenCalledWith("/all");

    // Simulate landing on /all and flushing the queued toast.
    flushQueuedToast();

    const toastEl = document.querySelector<HTMLLIElement>("[data-toast]");
    expect(toastEl).not.toBeNull();
    expect(toastEl?.classList.contains("offroast-toast-muted")).toBe(true);
    expect(toastEl?.classList.contains("offroast-toast-persistent")).toBe(false);
    expect(toastEl?.style.getPropertyValue("--toast-duration")).toBe("8000ms");
    expect(toastEl?.querySelector("[data-toast-title]")?.textContent).toBe("Deleted");
    expect(toastEl?.querySelector("[data-toast-description]")?.textContent).toBe("Colombia Pink Bourbon");

    const undoBtn = toastEl?.querySelector("[data-toast-action]");
    expect(undoBtn?.textContent).toBe("Undo");
    const closeBtn = toastEl?.querySelector("[data-toast-close]");
    expect(closeBtn?.getAttribute("aria-label")).toBe("Dismiss notification");

    await fireEvent.click(undoBtn!);
    await vi.waitFor(() => expect(actions.bags.restore).toHaveBeenCalledWith({ id: 77 }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    // Flushing the post-reload toast announces "Undone.".
    flushQueuedToast();
    expect(document.querySelector("[data-toast-title]")?.textContent).toBe("Undone.");
  });

  it("shows an error toast without reloading when restore returns an error", async () => {
    actions.bags.delete = vi.fn().mockResolvedValue({ data: { ok: true, deletedId: 88 } });
    actions.bags.restore = vi.fn().mockResolvedValue({ error: { message: "Deleted bag not found." } });
    vi.spyOn(location, "assign").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});

    render(DeleteBag, { props: { id: 14, title: "Kenya Nyeri" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await vi.waitFor(() => expect(actions.bags.delete).toHaveBeenCalledWith({ id: 14 }));

    flushQueuedToast();
    const undoBtn = document.querySelector("[data-toast-action]")!;
    await fireEvent.click(undoBtn);

    await vi.waitFor(() => {
      const errToast = document.querySelector("[data-toast].offroast-toast-error");
      expect(errToast).not.toBeNull();
      expect(errToast?.querySelector("[data-toast-description]")?.textContent).toBe("Deleted bag not found.");
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows a network error toast without reloading when restore rejects", async () => {
    actions.bags.delete = vi.fn().mockResolvedValue({ data: { ok: true, deletedId: 89 } });
    actions.bags.restore = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(location, "assign").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});

    render(DeleteBag, { props: { id: 15, title: "Ethiopia Worka" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await vi.waitFor(() => expect(actions.bags.delete).toHaveBeenCalledWith({ id: 15 }));

    flushQueuedToast();
    const undoBtn = document.querySelector("[data-toast-action]")!;
    await fireEvent.click(undoBtn);

    await vi.waitFor(() => {
      const errToast = document.querySelector("[data-toast].offroast-toast-error");
      expect(errToast).not.toBeNull();
      expect(errToast?.querySelector("[data-toast-description]")?.textContent).toBe(NETWORK_ERROR);
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it("dismisses cleanly on Escape while focused inside the toast and restores focus", async () => {
    actions.bags.delete = vi.fn().mockResolvedValue({ data: { ok: true, deletedId: 90 } });
    vi.spyOn(location, "assign").mockImplementation(() => {});

    render(DeleteBag, { props: { id: 16, title: "Guatemala La Soledad" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await vi.waitFor(() => expect(actions.bags.delete).toHaveBeenCalledWith({ id: 16 }));

    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "Search";
    document.getElementById("main-content")?.appendChild(outside);
    outside.focus();

    flushQueuedToast();
    const undoBtn = document.querySelector("[data-toast-action]") as HTMLElement;
    undoBtn.focus();
    undoBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: outside }));
    undoBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(document.querySelector("[data-toast]")).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it("groups Yes, delete and Keep in a non-wrapping mobile row with role=group and restores focus on Escape", async () => {
    render(DeleteBag, { props: { id: 17, title: "Washed Gesha" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));

    const group = screen.getByRole("group", { name: "Delete this bag?" });
    const prompt = screen.getByText("Delete this bag?");
    const confirmBtn = screen.getByRole("button", { name: "Yes, delete" });
    const keepBtn = screen.getByRole("button", { name: "Keep" });
    const buttonGroup = confirmBtn.parentElement!;

    expect(group.getAttribute("aria-labelledby")).toBe(prompt.id);
    expect(prompt.id).not.toBe("");
    expect(group.className).toContain("max-sm:w-full");
    expect(group.className).toContain("max-sm:flex-col");
    expect(group.className).toContain("max-sm:items-stretch");
    expect(prompt.parentElement).toBe(group);
    expect(buttonGroup.tagName).toBe("SPAN");
    expect(buttonGroup.parentElement).toBe(group);
    expect(keepBtn.parentElement).toBe(buttonGroup);
    expect(buttonGroup.className).toContain("flex-nowrap");
    expect(confirmBtn.className).toContain("max-sm:flex-1");
    expect(keepBtn.className).toContain("max-sm:flex-1");

    confirmBtn.focus();
    await fireEvent.keyDown(confirmBtn, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Delete this bag?" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete bag" }));
  });
});
