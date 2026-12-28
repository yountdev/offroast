import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BagEditor from "../../src/components/bags/BagEditor.svelte";
import BagPhoto from "../../src/components/bags/BagPhoto.svelte";
import DeleteBag from "../../src/components/bags/DeleteBag.svelte";
import DosesBand from "../../src/components/bags/DosesBand.svelte";
import { NETWORK_ERROR, actions as clientActions } from "../../src/lib/client";
import type { Bag } from "../../src/lib/db/bags";
import { dismissToasts, initToastHost, showToast } from "../../src/lib/toast";
import { actions as rawActions } from "../helpers/astro-actions";
import "../../src/scripts/bag-actions";

function makeBag(overrides: Partial<Bag> = {}): Bag {
  return {
    id: 42,
    name: "Kamwangi AA",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: "https://example.com/coffee",
    image_key: "img-42",
    region: null,
    producer: null,
    farm: null,
    roaster: null,
    origin: null,
    amount_g: 250,
    roast_date: "2026-11-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: 20,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    roast_level: null,
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-01 09:00:00",
    updated_at: "2026-11-01 09:00:00",
    ...overrides,
  };
}

let disposeToastHost: (() => void) | undefined;

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
  disposeToastHost = initToastHost();
});

afterEach(() => {
  cleanup();
  disposeToastHost?.();
  disposeToastHost = undefined;
  dismissToasts();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("live action proxy in src/lib/client.ts", () => {
  it("catches rejected promises from astro:actions and returns calm error copy", async () => {
    rawActions.bags.update = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const res = await clientActions.bags.update({ id: 42, state: "open", today: "2026-12-10" });
    expect(res).toEqual({ error: { message: NETWORK_ERROR } });
  });

  it("passes through resolved action results unchanged", async () => {
    const payload = { data: { id: 42, state: "open" } };
    rawActions.bags.update = vi.fn().mockResolvedValue(payload);
    const res = await clientActions.bags.update({ id: 42, state: "open", today: "2026-12-10" });
    expect(res).toBe(payload);
  });
});

describe("bag-actions.ts resilience and atomic compound thaws", () => {
  it("unlocks Up Next button, restores label and focus, and announces error on rejected request", async () => {
    rawActions.bags.update = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const host = document.createElement("div");
    host.dataset.upNext = "";
    host.innerHTML = `
      <button type="button" data-bag-action="open" data-id="42" data-prev-state="sealed" data-bag-name="Bukeye" data-up-next-action>
        <span data-action-label>Open bag</span>
        <span data-action-busy aria-hidden="true">Saving…</span>
      </button>
      <p data-up-next-error role="alert"></p>
    `;
    document.body.appendChild(host);

    const btn = host.querySelector("button")!;
    const label = host.querySelector("[data-action-label]")!;
    const busy = host.querySelector("[data-action-busy]")!;
    const err = host.querySelector("[data-up-next-error]")!;

    btn.click();

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.hasAttribute("aria-busy")).toBe(false);
      expect(label.hasAttribute("aria-hidden")).toBe(false);
      expect(busy.getAttribute("aria-hidden")).toBe("true");
      expect(err.textContent).toBe(NETWORK_ERROR);
      expect(document.activeElement).toBe(btn);
    });
  });

  it("unlocks menu button and restores original label on rejected thaw", async () => {
    rawActions.bags.thaw = vi.fn().mockRejectedValue(new TypeError("NetworkError"));
    rawActions.bags.update = vi.fn();

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.bagAction = "thaw";
    btn.dataset.id = "42";
    btn.dataset.prevState = "frozen";
    btn.dataset.bagName = "Worka";
    btn.textContent = "Thaw";
    document.body.appendChild(btn);

    btn.click();

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.hasAttribute("aria-busy")).toBe(false);
      expect(btn.textContent).toBe("Thaw");
      expect(document.querySelector("[data-toast]")?.textContent).toContain(NETWORK_ERROR);
    });
    expect(rawActions.bags.update).not.toHaveBeenCalled();
  });
});

describe("Svelte component busy-state recovery on rejected requests", () => {
  it("BagEditor unlocks buttons and shows alert when action rejects, allowing immediate retry", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ data: { id: 42, state: "open" } });

    render(BagEditor, { props: { bag: makeBag({ state: "sealed" }), today: "2026-12-10" } });
    const openBtn = screen.getByRole("button", { name: "Open bag" }) as HTMLButtonElement;

    await fireEvent.click(openBtn);
    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(openBtn.disabled).toBe(false);

    await fireEvent.click(openBtn);
    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledTimes(2));
  });

  it("DosesBand unlocks Thaw doses button and shows alert when action rejects", async () => {
    rawActions.bags.thaw = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    render(DosesBand, { props: { id: 42, name: "Red Fruits", since: "2026-11-16", today: "2026-12-10" } });

    const btn = screen.getByRole("button", { name: "Thaw doses" }) as HTMLButtonElement;
    await fireEvent.click(btn);
    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(btn.disabled).toBe(false);
  });

  it("DeleteBag unlocks confirmation button and shows alert when action rejects", async () => {
    rawActions.bags.delete = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    render(DeleteBag, { props: { id: 42, title: "Kamwangi AA" } });

    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    const confirmBtn = screen.getByRole("button", { name: "Yes, delete" }) as HTMLButtonElement;
    await fireEvent.click(confirmBtn);
    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(confirmBtn.disabled).toBe(false);
  });

  it("BagPhoto resets Uploading state, clears file input, and shows inline alert when fetch rejects", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const { container } = render(BagPhoto, { props: { bag: makeBag() } });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "bag.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await fireEvent.change(input);

    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(input.disabled).toBe(false);
    expect(input.value).toBe("");
    expect(screen.getByText("Upload photo")).toBeTruthy();
  });

  it("BagPhoto falls back to a plain error message when upload returns HTTP 502 with HTML", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>", {
        status: 502,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
    );
    const { container } = render(BagPhoto, { props: { bag: makeBag() } });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "bag.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await fireEvent.change(input);

    const alert = await screen.findByText("Upload failed.", { selector: '[role="alert"]:not([data-toast-live])' });
    expect(alert.textContent).toBe("Upload failed.");
    expect(alert.textContent).not.toContain("<html");
  });

  it("BagPhoto preserves short text/plain error messages like HTTP 413 size limit", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Image must be under 5 MB.", {
        status: 413,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }),
    );
    const { container } = render(BagPhoto, { props: { bag: makeBag() } });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "bag.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await fireEvent.change(input);

    const alert = await screen.findByText("Image must be under 5 MB.", {
      selector: '[role="alert"]:not([data-toast-live])',
    });
    expect(alert.textContent).toBe("Image must be under 5 MB.");
  });

  it("BagPhoto rejects HTML markup even when Content-Type is text/plain and caps overly long messages", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("<html><body>502 Bad Gateway</body></html>", {
          status: 502,
          headers: { "Content-Type": "text/plain" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("x".repeat(250), {
          status: 500,
          headers: { "Content-Type": "text/plain" },
        }),
      );
    const { container } = render(BagPhoto, { props: { bag: makeBag() } });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "bag.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await fireEvent.change(input);
    expect(
      (await screen.findByText("Upload failed.", { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe("Upload failed.");

    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await fireEvent.change(input);
    expect(
      (await screen.findByText("Upload failed.", { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe("Upload failed.");
  });

  it("BagPhoto resets pick and remove controls when actions reject", async () => {
    rawActions.bags.listImages = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    rawActions.bags.removeImage = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    render(BagPhoto, { props: { bag: makeBag() } });

    const pickBtn = screen.getByRole("button", { name: "Change image" }) as HTMLButtonElement;
    await fireEvent.click(pickBtn);
    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(pickBtn.disabled).toBe(false);
    expect(pickBtn.textContent?.trim()).toBe("Change image");

    await fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    const confirmRemove = screen.getByRole("button", { name: "Yes, remove" }) as HTMLButtonElement;
    await fireEvent.click(confirmRemove);
    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(confirmRemove.disabled).toBe(false);
  });
});

describe("toast Undo click handler", () => {
  it("shows an error toast with zero unhandled rejections when Undo fails offline", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      rawActions.bags.freeze = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      showToast("Worka thawed.", { undo: { type: "freeze", id: 42 } });

      const undoBtn = document.querySelector("[data-toast-action]") as HTMLButtonElement;
      undoBtn.click();

      await vi.waitFor(() => {
        const toasts = [...document.querySelectorAll("[data-toast]")];
        expect(toasts.some((el) => el.textContent?.includes(NETWORK_ERROR))).toBe(true);
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
