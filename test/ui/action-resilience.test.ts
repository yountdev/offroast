import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExportData from "../../src/components/ExportData.svelte";
import Login from "../../src/components/Login.svelte";
import Passkeys from "../../src/components/Passkeys.svelte";
import DeleteAccount from "../../src/components/account/DeleteAccount.svelte";
import Devices from "../../src/components/account/Devices.svelte";
import Profile from "../../src/components/account/Profile.svelte";
import BagEditor from "../../src/components/bags/BagEditor.svelte";
import BagForm from "../../src/components/bags/BagForm.svelte";
import BagPhoto from "../../src/components/bags/BagPhoto.svelte";
import DeleteBag from "../../src/components/bags/DeleteBag.svelte";
import DosesBand from "../../src/components/bags/DosesBand.svelte";
import { NEW_BAG } from "../../src/components/bags/types";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import { NETWORK_ERROR, actions as clientActions, notifyNavFailed } from "../../src/lib/client";
import { registerConfirm, withRecentSignIn } from "../../src/lib/confirm-identity.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { OrderView, SubscriptionView } from "../../src/lib/db/pricing";
import { dismissToasts, initToastHost, showToast } from "../../src/lib/toast";
import { hasUnsavedChanges } from "../../src/lib/unsaved";
import { actions as rawActions } from "../helpers/astro-actions";
import { flushMicrotasks } from "../helpers/timing";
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
    expect(res).toEqual({ error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } });
  });

  it("wraps auth and account action groups with normalized NETWORK_ERROR results", async () => {
    rawActions.auth = { requestEmailLink: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };
    rawActions.account = { endSession: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };

    const authRes = await clientActions.auth.requestEmailLink(new FormData());
    const accountRes = await clientActions.account.endSession({ id: "sess-1" });

    expect(authRes).toEqual({ error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } });
    expect(accountRes).toEqual({ error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } });
  });

  it("passes through resolved action results unchanged", async () => {
    const payload = { data: { id: 42, state: "open" } };
    rawActions.bags.update = vi.fn().mockResolvedValue(payload);
    const res = await clientActions.bags.update({ id: 42, state: "open", today: "2026-12-10" });
    expect(res).toBe(payload);
  });
});

describe("withRecentSignIn error resilience", () => {
  it("resolves to a structured NETWORK_ERROR when the initial run() rejects", async () => {
    const res = await withRecentSignIn(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(res).toEqual({ error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } });
  });

  it("resolves to a structured NETWORK_ERROR when the post-confirmation run() rejects", async () => {
    const unregister = registerConfirm(async () => true);
    try {
      const run = vi
        .fn()
        .mockResolvedValueOnce({ error: { code: "FORBIDDEN", message: "Recent sign-in required." } })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const res = await withRecentSignIn(run);
      expect(run).toHaveBeenCalledTimes(2);
      expect(res).toEqual({ error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } });
    } finally {
      unregister();
    }
  });
});

function dispatchPopoverToggle(popover: HTMLElement, newState: "open" | "closed", source?: HTMLElement | null) {
  const event = new Event("toggle") as Event & { newState: string; oldState: string; source?: Element | null };
  event.newState = newState;
  event.oldState = newState === "open" ? "closed" : "open";
  if (source !== undefined) event.source = source;
  popover.dispatchEvent(event);
}

function mockPopoverOpenState(popover: HTMLElement, isOpen: () => boolean) {
  const nativeMatches = HTMLElement.prototype.matches;
  vi.spyOn(popover, "matches").mockImplementation((selector: string) => {
    if (selector === ":popover-open") return isOpen();
    return nativeMatches.call(popover, selector);
  });
}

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
      expect(document.activeElement).toBe(btn);
    });
    expect(rawActions.bags.update).not.toHaveBeenCalled();
  });

  it("restores focus to an open bag menu item when the request fails", async () => {
    rawActions.bags.freeze = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.bagMenuButton = "";
    trigger.setAttribute("popovertarget", "bag-menu-open-err");
    trigger.textContent = "Actions";

    const menu = document.createElement("div");
    menu.id = "bag-menu-open-err";
    menu.setAttribute("data-bag-menu", "");
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Freeze</button>
    `;
    document.body.appendChild(trigger);
    document.body.appendChild(menu);
    mockPopoverOpenState(menu, () => true);

    trigger.click();
    dispatchPopoverToggle(menu, "open", trigger);
    const btn = menu.querySelector("button")!;
    expect(document.activeElement).toBe(btn);

    // Simulate browser dropping focus to document.body when the clicked control becomes disabled.
    btn.blur();
    expect(document.activeElement).toBe(document.body);
    btn.click();

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(document.querySelector("[data-toast]")?.textContent).toContain(NETWORK_ERROR);
      expect(document.activeElement).toBe(btn);
    });
  });

  it("falls back to the menu trigger when the popover closes during a failed menu request", async () => {
    let rejectRequest!: (err: Error) => void;
    rawActions.bags.freeze = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectRequest = reject;
        }),
    );

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.bagMenuButton = "";
    trigger.setAttribute("popovertarget", "bag-menu-closed-err");
    trigger.textContent = "Actions";

    const menu = document.createElement("div");
    menu.id = "bag-menu-closed-err";
    menu.setAttribute("data-bag-menu", "");
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Freeze</button>
    `;
    document.body.appendChild(trigger);
    document.body.appendChild(menu);

    let open = true;
    mockPopoverOpenState(menu, () => open);

    trigger.click();
    dispatchPopoverToggle(menu, "open", trigger);
    const btn = menu.querySelector("button")!;
    btn.blur();
    btn.click();

    // Popover closes while the request is still in flight; busy item prevents premature focus move.
    open = false;
    dispatchPopoverToggle(menu, "closed");
    expect(document.activeElement).toBe(document.body);

    rejectRequest(new TypeError("Failed to fetch"));

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("does not steal focus if the user tabbed elsewhere while a bag menu request failed", async () => {
    let rejectRequest!: (err: Error) => void;
    rawActions.bags.freeze = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectRequest = reject;
        }),
    );

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.bagMenuButton = "";
    trigger.setAttribute("popovertarget", "bag-menu-blur-err");
    trigger.textContent = "Actions";

    const otherBtn = document.createElement("button");
    otherBtn.type = "button";
    otherBtn.textContent = "Other control";

    const menu = document.createElement("div");
    menu.id = "bag-menu-blur-err";
    menu.setAttribute("data-bag-menu", "");
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Freeze</button>
    `;
    document.body.appendChild(trigger);
    document.body.appendChild(otherBtn);
    document.body.appendChild(menu);
    mockPopoverOpenState(menu, () => true);

    trigger.click();
    dispatchPopoverToggle(menu, "open", trigger);
    const btn = menu.querySelector("button")!;
    btn.click();

    otherBtn.focus();
    expect(document.activeElement).toBe(otherBtn);

    rejectRequest(new TypeError("Failed to fetch"));

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(document.querySelector("[data-toast]")?.textContent).toContain(NETWORK_ERROR);
    });
    expect(document.activeElement).toBe(otherBtn);
  });

  it("skips focusing a disabled or disconnected menu trigger when a closed menu request fails", async () => {
    let rejectRequest!: (err: Error) => void;
    rawActions.bags.freeze = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectRequest = reject;
        }),
    );

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.bagMenuButton = "";
    trigger.setAttribute("popovertarget", "bag-menu-disabled-trigger");
    trigger.textContent = "Actions";

    const menu = document.createElement("div");
    menu.id = "bag-menu-disabled-trigger";
    menu.setAttribute("data-bag-menu", "");
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Freeze</button>
    `;
    document.body.appendChild(trigger);
    document.body.appendChild(menu);
    mockPopoverOpenState(menu, () => false);

    trigger.click();
    dispatchPopoverToggle(menu, "open", trigger);
    const btn = menu.querySelector("button")!;
    btn.blur();
    btn.click();

    trigger.disabled = true;
    rejectRequest(new TypeError("Failed to fetch"));

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
    });
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps bag menu open and restores original label when a menu action fails", async () => {
    rawActions.bags.thaw = vi.fn().mockRejectedValue(new TypeError("NetworkError"));

    const menu = document.createElement("div");
    menu.setAttribute("data-bag-menu", "");
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="thaw" data-id="42" data-prev-state="frozen" data-bag-name="Worka">Thaw</button>
    `;
    document.body.appendChild(menu);

    const btn = menu.querySelector("button")!;
    btn.click();

    await vi.waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.hasAttribute("aria-busy")).toBe(false);
      expect(btn.textContent).toBe("Thaw");
      expect(document.querySelector("[data-toast]")?.textContent).toContain(NETWORK_ERROR);
    });
    expect(hidePopover).not.toHaveBeenCalled();
  });

  it("hides bag menu immediately on a successful non-board action", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: { id: 42, state: "open" } });

    const menu = document.createElement("div");
    menu.setAttribute("data-bag-menu", "");
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="open" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Open</button>
    `;
    document.body.appendChild(menu);

    expect(document.querySelector("[data-board]")).toBeNull();
    menu.querySelector("button")!.click();

    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledOnce());
    await flushMicrotasks();

    expect(hidePopover).toHaveBeenCalledOnce();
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

describe("auth and account component error recovery on rejected requests", () => {
  it("Login.svelte sendLink clears busy, resets Turnstile, restores focus, and shows NETWORK_ERROR", async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    let capturedCallback: (() => void) | undefined;
    (window as unknown as { turnstile?: unknown }).turnstile = {
      render: (_el: HTMLElement, options: { callback?: () => void }) => {
        capturedCallback = options.callback;
        return "widget-1";
      },
      reset,
    };
    rawActions.auth = {
      requestEmailLink: vi.fn().mockImplementation(async () => {
        (document.activeElement as HTMLElement | null)?.blur();
        throw new TypeError("Failed to fetch");
      }),
    };

    try {
      render(Login, { props: { sender: "coffee@example.com", siteKey: "test-site-key" } });
      const script = document.head.querySelector('script[src*="turnstile"]') as HTMLScriptElement;
      script.onload?.(new Event("load"));
      capturedCallback?.();

      await user.type(screen.getByLabelText("Email"), "member@example.com");
      const submitBtn = screen.getByRole("button", { name: "Continue with email" }) as HTMLButtonElement;
      await user.click(submitBtn);

      expect(
        (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
      ).toBe(NETWORK_ERROR);
      expect(submitBtn.disabled).toBe(false);
      expect(reset).toHaveBeenCalledWith("widget-1");
      await vi.waitFor(() => expect(document.activeElement).toBe(submitBtn));
    } finally {
      delete (window as unknown as { turnstile?: unknown }).turnstile;
      document.head.querySelector('script[src*="turnstile"]')?.remove();
    }
  });

  it("Login.svelte useCode clears busy, restores focus, and shows NETWORK_ERROR", async () => {
    const user = userEvent.setup();
    rawActions.auth = {
      requestEmailLink: vi.fn().mockResolvedValue({ data: { sent: true } }),
      redeemEmailCode: vi.fn().mockImplementation(async () => {
        (document.activeElement as HTMLElement | null)?.blur();
        throw new TypeError("Failed to fetch");
      }),
    };

    render(Login, { props: { sender: "coffee@example.com" } });
    await user.type(screen.getByLabelText("Email"), "member@example.com");
    await user.click(screen.getByRole("button", { name: "Continue with email" }));

    const codeInput = await screen.findByLabelText("Or enter the code from your email.");
    await user.type(codeInput, "ABCD1234");
    const submitBtn = screen.getByRole("button", { name: "Sign in with code" }) as HTMLButtonElement;
    await user.click(submitBtn);

    const codeError = await screen.findByText(NETWORK_ERROR, { selector: '#code-error[role="alert"]' });
    expect(codeError.textContent).toBe(NETWORK_ERROR);
    expect(submitBtn.disabled).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(submitBtn));
  });

  it("Passkeys.svelte rename and remove clear busy state, keep controls clickable, and render NETWORK_ERROR", async () => {
    const user = userEvent.setup();
    rawActions.auth = {
      renamePasskey: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      deletePasskey: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };

    render(Passkeys, {
      props: {
        initial: [{ id: "k1", name: "Mac", createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: null }],
        accountName: "Off Roast 7KQ2",
      },
    });

    await user.click(screen.getByRole("button", { name: "Rename Mac" }));
    const saveBtn = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await user.click(saveBtn);

    const renameAlert = await screen.findByText(NETWORK_ERROR, { selector: '#rename-error[role="alert"]' });
    expect(renameAlert.textContent).toBe(NETWORK_ERROR);
    expect(saveBtn.disabled).toBe(false);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Remove Mac" }));
    const confirmRemove = screen.getByRole("button", { name: "Yes, remove" }) as HTMLButtonElement;
    await user.click(confirmRemove);

    const removeAlert = await screen.findByText(NETWORK_ERROR, { selector: '#passkeys-error[role="alert"]' });
    expect(removeAlert.textContent).toBe(NETWORK_ERROR);
    expect(confirmRemove.disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Keep" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("DeleteAccount.svelte remove clears busy and displays NETWORK_ERROR on rejection", async () => {
    const user = userEvent.setup();
    rawActions.account = {
      delete: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };

    render(DeleteAccount, { props: { email: "a@example.com" } });
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    await user.type(screen.getByRole("textbox"), "a@example.com");
    const submitBtn = screen.getByRole("button", { name: "Delete my account" }) as HTMLButtonElement;
    await user.click(submitBtn);

    const alert = await screen.findByText(NETWORK_ERROR, { selector: '#delete-account-error[role="alert"]' });
    expect(alert.textContent).toBe(NETWORK_ERROR);
    expect(submitBtn.disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Keep account" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Devices.svelte signOut clears busy, restores focus, and displays NETWORK_ERROR on rejection", async () => {
    const user = userEvent.setup();
    rawActions.account = {
      endSession: vi.fn().mockImplementation(async () => {
        (document.activeElement as HTMLElement | null)?.blur();
        throw new TypeError("Failed to fetch");
      }),
    };

    render(Devices, {
      props: {
        initial: [
          { id: "dev-current", label: "MacBook Pro", current: true, active: "just now" },
          { id: "dev-1", label: "iPhone", current: false, active: "today" },
          { id: "dev-2", label: "iPad", current: false, active: "yesterday" },
        ],
      },
    });

    const iphoneBtn = screen.getByRole("button", { name: "Sign out iPhone" }) as HTMLButtonElement;
    const ipadBtn = screen.getByRole("button", { name: "Sign out iPad" }) as HTMLButtonElement;
    await user.click(iphoneBtn);

    expect(
      (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
    ).toBe(NETWORK_ERROR);
    expect(iphoneBtn.disabled).toBe(false);
    expect(ipadBtn.disabled).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(iphoneBtn));
  });

  it("ExportData.svelte download displays NETWORK_ERROR on rejection without navigating", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    rawActions.account = {
      checkRecent: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };

    try {
      render(ExportData, { props: { today: "2026-12-10" } });
      await fireEvent.click(screen.getByRole("link", { name: /Export everything/i }));

      expect(
        (await screen.findByText(NETWORK_ERROR, { selector: '[role="alert"]:not([data-toast-live])' })).textContent,
      ).toBe(NETWORK_ERROR);
      expect(assign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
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
      await flushMicrotasks();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("bag control recovery on offline navigation failure", () => {
  it("bag-actions.ts keeps Up Next button disabled on success, then unlocks and restores labels on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: { id: 42, state: "open" } });

    const host = document.createElement("div");
    host.dataset.upNext = "";
    host.innerHTML = `
      <button type="button" data-bag-action="open" data-id="42" data-prev-state="sealed" data-bag-name="Bukeye" data-up-next-action>
        <span data-action-label>Open bag</span>
        <span data-action-busy aria-hidden="true">Saving…</span>
      </button>
    `;
    document.body.appendChild(host);

    const btn = host.querySelector("button")!;
    const label = host.querySelector("[data-action-label]")!;
    const busy = host.querySelector("[data-action-busy]")!;

    btn.click();
    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledOnce());
    await flushMicrotasks();

    // Preserves double-click protection while waiting for refresh.
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(label.getAttribute("aria-hidden")).toBe("true");
    expect(busy.hasAttribute("aria-hidden")).toBe(false);

    notifyNavFailed(new URL("/", "https://offroast.app"));

    expect(btn.disabled).toBe(false);
    expect(btn.hasAttribute("aria-busy")).toBe(false);
    expect(label.hasAttribute("aria-hidden")).toBe(false);
    expect(busy.getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement).toBe(btn);
  });

  it("bag-actions.ts does not steal focus from another element on Up Next nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: { id: 42, state: "open" } });

    const host = document.createElement("div");
    host.dataset.upNext = "";
    host.innerHTML = `
      <button type="button" data-bag-action="open" data-id="42" data-prev-state="sealed" data-bag-name="Bukeye" data-up-next-action>
        <span data-action-label>Open bag</span>
        <span data-action-busy aria-hidden="true">Saving…</span>
      </button>
    `;
    const otherBtn = document.createElement("button");
    otherBtn.type = "button";
    otherBtn.textContent = "Other control";
    document.body.appendChild(host);
    document.body.appendChild(otherBtn);

    const btn = host.querySelector("button")!;
    btn.click();
    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledOnce());
    await flushMicrotasks();

    otherBtn.focus();
    notifyNavFailed(new URL("/", "https://offroast.app"));

    expect(btn.disabled).toBe(false);
    expect(document.activeElement).toBe(otherBtn);
  });

  it("bag-actions.ts restores menu button children and hides open bag menu popover on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.freeze = vi.fn().mockResolvedValue({ data: {} });

    const menu = document.createElement("div");
    menu.setAttribute("data-bag-menu", "");
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">
        <svg data-icon="snowflake"></svg>Freeze
      </button>
    `;
    document.body.appendChild(menu);

    const btn = menu.querySelector("button")!;
    btn.click();
    await vi.waitFor(() => expect(rawActions.bags.freeze).toHaveBeenCalledOnce());
    await flushMicrotasks();

    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe("Saving…");

    notifyNavFailed(new URL("/", "https://offroast.app"));

    expect(btn.disabled).toBe(false);
    expect(btn.hasAttribute("aria-busy")).toBe(false);
    expect(btn.querySelector('[data-icon="snowflake"]')).not.toBeNull();
    expect(btn.textContent?.trim()).toBe("Freeze");
    expect(hidePopover).toHaveBeenCalledOnce();
  });

  it("bag-actions.ts restores focus to the menu trigger after hidePopover on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.freeze = vi.fn().mockResolvedValue({ data: {} });

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.bagMenuButton = "";
    trigger.setAttribute("popovertarget", "bag-menu-nav-fail");
    trigger.textContent = "Actions";

    const menu = document.createElement("div");
    menu.id = "bag-menu-nav-fail";
    menu.setAttribute("data-bag-menu", "");
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    menu.innerHTML = `
      <button type="button" role="menuitem" data-bag-action="freeze" data-id="42" data-prev-state="sealed" data-bag-name="Worka">Freeze</button>
    `;
    document.body.appendChild(trigger);
    document.body.appendChild(menu);

    trigger.click();
    dispatchPopoverToggle(menu, "open", trigger);
    const btn = menu.querySelector("button")!;
    btn.blur();
    expect(document.activeElement).toBe(document.body);
    btn.click();

    await vi.waitFor(() => expect(rawActions.bags.freeze).toHaveBeenCalledOnce());
    await flushMicrotasks();

    notifyNavFailed(new URL("/", "https://offroast.app"));

    expect(btn.disabled).toBe(false);
    expect(hidePopover).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
  });

  it("bag-actions.ts returns focus to trigger when an idle popover closes, without stealing focus on switch", () => {
    const triggerA = document.createElement("button");
    triggerA.type = "button";
    triggerA.dataset.bagMenuButton = "";
    triggerA.setAttribute("popovertarget", "bag-menu-toggle-focus");
    triggerA.dataset.bagId = "1";
    triggerA.dataset.bagState = "sealed";
    triggerA.dataset.bagName = "Bag A";
    triggerA.textContent = "Actions A";

    const triggerB = document.createElement("button");
    triggerB.type = "button";
    triggerB.dataset.bagMenuButton = "";
    triggerB.setAttribute("popovertarget", "bag-menu-toggle-focus");
    triggerB.dataset.bagId = "2";
    triggerB.dataset.bagState = "open";
    triggerB.dataset.bagName = "Bag B";
    triggerB.textContent = "Actions B";

    const menu = document.createElement("div");
    menu.id = "bag-menu-toggle-focus";
    menu.setAttribute("data-bag-menu", "");
    menu.setAttribute("data-shared-bag-menu", "");
    document.body.appendChild(triggerA);
    document.body.appendChild(triggerB);
    document.body.appendChild(menu);

    triggerA.click();
    dispatchPopoverToggle(menu, "open", triggerA);
    expect(menu.contains(document.activeElement)).toBe(true);

    // Idle close returns focus to triggerA.
    dispatchPopoverToggle(menu, "closed");
    expect(triggerA.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(triggerA);

    // Switching directly from triggerA to triggerB does not bounce focus back to triggerA.
    let open = true;
    mockPopoverOpenState(menu, () => open);
    menu.hidePopover = vi.fn(() => {
      open = false;
      dispatchPopoverToggle(menu, "closed");
    });

    triggerA.click();
    dispatchPopoverToggle(menu, "open", triggerA);
    triggerB.focus();
    triggerB.click();
    expect(document.activeElement).toBe(triggerB);

    open = true;
    dispatchPopoverToggle(menu, "open", triggerB);
    expect(menu.contains(document.activeElement)).toBe(true);
    expect(triggerB.getAttribute("aria-expanded")).toBe("true");
  });

  it("BagEditor unlocks lifecycle and history controls and restores menu focus on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.freeze = vi.fn().mockResolvedValue({ data: {} });
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: {} });

    render(BagEditor, {
      props: {
        bag: makeBag({ state: "open", opened_on: "2026-11-20" }),
        today: "2026-12-10",
      },
    });

    const trigger = screen.getByRole("button", { name: "Actions for Kamwangi AA" }) as HTMLButtonElement;
    const menu = screen.getByRole("menu", { name: "Kamwangi AA" });
    const toggleEvent = Object.assign(new Event("toggle"), { newState: "open", oldState: "closed" });
    menu.dispatchEvent(toggleEvent);
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));

    const freezeBtn = screen.getByRole("menuitem", { name: "Freeze bag" }) as HTMLButtonElement;
    await fireEvent.click(freezeBtn);
    await vi.waitFor(() => expect(rawActions.bags.freeze).toHaveBeenCalledOnce());
    await flushMicrotasks();

    expect(trigger.getAttribute("aria-disabled")).toBe("true");
    expect(trigger.disabled).toBe(false);
    expect(freezeBtn.getAttribute("aria-disabled")).toBe("true");
    expect(freezeBtn.disabled).toBe(false);

    notifyNavFailed(new URL("/bags/42", "https://offroast.app"));

    await vi.waitFor(() => expect(trigger.getAttribute("aria-disabled")).toBeNull());
    expect(freezeBtn.getAttribute("aria-disabled")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));

    // History date edit also unlocks on nav failure.
    await fireEvent.click(screen.getByRole("button", { name: "Edit Opened date" }));
    const saveBtn = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await fireEvent.click(saveBtn);
    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledOnce());
    await flushMicrotasks();
    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(saveBtn.disabled).toBe(false);

    notifyNavFailed(new URL("/bags/42", "https://offroast.app"));
    await vi.waitFor(() => expect(saveBtn.getAttribute("aria-disabled")).toBeNull());
  });

  it("DosesBand keeps Thaw doses disabled on success, then unlocks on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.thaw = vi.fn().mockResolvedValue({ data: {} });

    render(DosesBand, { props: { id: 42, name: "Red Fruits", since: "2026-11-16", today: "2026-12-10" } });
    const btn = screen.getByRole("button", { name: "Thaw doses" }) as HTMLButtonElement;

    await fireEvent.click(btn);
    await vi.waitFor(() => expect(rawActions.bags.thaw).toHaveBeenCalledOnce());
    await flushMicrotasks();
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.disabled).toBe(false);

    notifyNavFailed(new URL("/bags/42", "https://offroast.app"));
    await vi.waitFor(() => expect(btn.getAttribute("aria-disabled")).toBeNull());
  });

  it("DeleteBag transitions to a post-delete /all recovery link without re-enabling Yes, delete on nav failure", async () => {
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
    rawActions.bags.delete = vi.fn().mockResolvedValue({ data: { ok: true, deletedId: 77 } });

    render(DeleteBag, { props: { id: 42, title: "Kamwangi AA" } });
    await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
    const confirmBtn = screen.getByRole("button", { name: "Yes, delete" }) as HTMLButtonElement;
    await fireEvent.click(confirmBtn);
    await vi.waitFor(() => expect(rawActions.bags.delete).toHaveBeenCalledOnce());
    await flushMicrotasks();
    expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
    expect(confirmBtn.disabled).toBe(false);

    notifyNavFailed(new URL("/all", "https://offroast.app"));

    const recoveryLink = await screen.findByRole("link", { name: "Go to All bags" });
    expect(recoveryLink.getAttribute("href")).toBe("/all");
    expect(screen.queryByRole("button", { name: "Yes, delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete bag" })).toBeNull();

    assign.mockClear();
    await fireEvent.click(recoveryLink);
    expect(assign).toHaveBeenCalledWith("/all");
  });

  it("keeps a request that is still in flight locked when another page fails to load", async () => {
    rawActions.bags.thaw = vi.fn().mockReturnValue(new Promise(() => {}));
    render(DosesBand, { props: { id: 42, name: "Red Fruits", since: "2026-11-16", today: "2026-12-10" } });
    const btn = screen.getByRole("button", { name: "Thaw doses" }) as HTMLButtonElement;

    await fireEvent.click(btn);
    await flushMicrotasks();
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();

    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.disabled).toBe(false);
  });

  it("OrderPage re-engages unsaved guard on save refresh failure and ignores in-flight nav failures", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    let resolveUpdate!: (value: { data: { ok: boolean } }) => void;
    rawActions.pricing = {
      ...rawActions.pricing,
      updateOrder: vi.fn(
        () =>
          new Promise<{ data: { ok: boolean } }>((resolve) => {
            resolveUpdate = resolve;
          }),
      ),
    };

    const order: OrderView = {
      id: 10,
      title: "Sey",
      seller: "Sey",
      ordered_on: "2026-12-01",
      box: false,
      expected: 1,
      missing: 0,
      missing_cents: 0,
      split: "weight",
      total_cents: 2400,
      items_cents: 2400,
      shipping_cents: 0,
      tax_cents: 0,
      discount_cents: 0,
      note: null,
      bags: [],
      lines: [{ label: "Items", cents: 2400, muted: false }],
    };

    const user = userEvent.setup();
    render(OrderPage, { props: { order, sellers: ["Sey"], today: "2026-12-10" } });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.type(screen.getByLabelText("Note"), "Holiday box");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save order" }));
    await vi.waitFor(() => expect(rawActions.pricing.updateOrder).toHaveBeenCalledOnce());

    // Unrelated nav failure while updateOrder is still in flight leaves submit state intact.
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();
    expect(screen.getByRole("button", { name: "Saving…" }).getAttribute("aria-disabled")).toBe("true");

    resolveUpdate({ data: { ok: true } });
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));

    // Offline refresh failure re-engages guardUnsavedChanges for the still-open dirty form.
    notifyNavFailed(new URL("/orders/10", "https://offroast.app"));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));
  });

  it("OrderPage enters deleted-offline recovery view on delete nav failure and hides order controls", async () => {
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
    let resolveDelete!: (value: { data: { ok: boolean } }) => void;
    rawActions.pricing = {
      ...rawActions.pricing,
      deleteOrder: vi.fn(
        () =>
          new Promise<{ data: { ok: boolean } }>((resolve) => {
            resolveDelete = resolve;
          }),
      ),
    };

    const order: OrderView = {
      id: 10,
      title: "Sey",
      seller: "Sey",
      ordered_on: "2026-12-01",
      box: false,
      expected: 1,
      missing: 0,
      missing_cents: 0,
      split: "weight",
      total_cents: 2400,
      items_cents: 2400,
      shipping_cents: 0,
      tax_cents: 0,
      discount_cents: 0,
      note: null,
      bags: [
        {
          id: 42,
          order_id: 10,
          name: "Kamwangi AA",
          roaster_id: 1,
          roaster: "Sey",
          amount_g: 250,
          roast_date: "2026-11-28",
          item_cents: null,
          cost_cents: 2400,
          cost_per_100g_cents: 960,
        },
      ],
      lines: [{ label: "Items", cents: 2400, muted: false }],
    };

    const user = userEvent.setup();
    render(OrderPage, {
      props: {
        order,
        sellers: ["Sey"],
        unlinkedBags: [{ id: 99, name: "Worka", roaster: "April", amount_g: 250, roast_date: "2026-11-30" }],
        today: "2026-12-10",
        returnTo: "/bags/42",
      },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.click(screen.getByRole("button", { name: "Delete order" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(rawActions.pricing.deleteOrder).toHaveBeenCalledOnce());

    // Unrelated nav failure while deleteOrder is still in flight does not enter recovery view.
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();
    expect(screen.queryByRole("link", { name: "Go back" })).toBeNull();

    resolveDelete({ data: { ok: true } });
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/bags/42"));

    notifyNavFailed(new URL("/bags/42", "https://offroast.app"));

    const recoveryLink = await screen.findByRole("link", { name: "Go back" });
    expect(recoveryLink.getAttribute("href")).toBe("/bags/42");
    await vi.waitFor(() => expect(document.activeElement).toBe(recoveryLink));
    expect(hasUnsavedChanges()).toBe(false);
    expect(screen.queryByRole("button", { name: "Edit order" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Unlink/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete order" })).toBeNull();

    assign.mockClear();
    await fireEvent.click(recoveryLink);
    expect(assign).toHaveBeenCalledWith("/bags/42");
  });

  it("PricesSettings re-engages unsaved guard after failed run() and submitOrder() navigations", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
    let resolveSub!: (value: { data: { id: number } }) => void;
    rawActions.pricing = {
      ...rawActions.pricing,
      updateSubscription: vi.fn(
        () =>
          new Promise<{ data: { id: number } }>((resolve) => {
            resolveSub = resolve;
          }),
      ),
      createOrder: vi.fn().mockResolvedValue({ data: { id: 55 } }),
    };

    const sub: SubscriptionView = {
      id: 1,
      seller: "Sey",
      name: "Monthly",
      bags_per_box: 2,
      price_cents: 4200,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
      ended: false,
      box_cents: 4200,
      boxes: [],
    };

    const user = userEvent.setup();
    render(PricesSettings, {
      props: {
        subscriptions: [sub],
        orders: [],
        sellers: ["Sey"],
        tracking: true,
      },
    });

    await user.click(screen.getByRole("button", { name: "Edit Sey Monthly" }));
    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
    await user.type(nameInput, " Plus");
    expect(hasUnsavedChanges()).toBe(true);

    // Save subscription via run()
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(rawActions.pricing.updateSubscription).toHaveBeenCalledOnce());

    // Unrelated nav failure while in flight leaves request locked.
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();
    expect(screen.getByRole("button", { name: "Saving…" }).getAttribute("aria-disabled")).toBe("true");

    resolveSub({ data: { id: 1 } });
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));

    // Offline refresh failure re-engages guardUnsavedChanges for the open subscription draft.
    notifyNavFailed(new URL("/settings/prices", "https://offroast.app"));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));

    // Create a new order while subscription draft is still open and dirty.
    await user.click(screen.getByRole("button", { name: "New order" }));
    await user.type(screen.getByLabelText("Total ($)"), "24");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await vi.waitFor(() => expect(rawActions.pricing.createOrder).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/orders/55"));
    expect(hasUnsavedChanges()).toBe(false);

    // Offline nav failure to the new order page re-engages guardUnsavedChanges for the still-open subscription draft.
    notifyNavFailed(new URL("/orders/55", "https://offroast.app"));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));
  });

  it("BagForm re-engages unsaved guard on failed cancel or submit navigation while ignoring in-flight submits", async () => {
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
    let resolveSubmit!: (value: string | null) => void;
    const submit = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          resolveSubmit = resolve;
        }),
    );

    const user = userEvent.setup();
    render(BagForm, {
      props: {
        initial: { ...NEW_BAG, roast_date: "2026-12-01" },
        lists: {
          roasters: [],
          origins: [],
          regions: [],
          producers: [],
          farms: [],
          processing: [],
          varietals: [],
          tasting_notes: [],
        },
        today: "2026-12-10",
        submitLabel: "Add bag",
        cancelHref: "/",
        submit,
      },
    });

    await user.type(screen.getByLabelText("Name"), "Worka");
    expect(hasUnsavedChanges()).toBe(true);

    // Confirm cancel sets allowUnload = true and navigates to cancelHref.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(assign).toHaveBeenCalledWith("/");
    expect(hasUnsavedChanges()).toBe(false);

    // Failed cancel navigation re-engages guardUnsavedChanges.
    notifyNavFailed(new URL("/", "https://offroast.app"));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));

    // Submit sets busy = true and allowUnload = true.
    await user.click(screen.getByRole("button", { name: "Add bag" }));
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(hasUnsavedChanges()).toBe(false);

    // Unrelated nav failure while submit is still in flight does not reset allowUnload.
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();
    expect(hasUnsavedChanges()).toBe(false);

    // Once submit resolves (busy = false), a subsequent failed navigation re-engages guardUnsavedChanges.
    resolveSubmit(null);
    await vi.waitFor(() =>
      expect((screen.getByRole("button", { name: "Add bag" }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(hasUnsavedChanges()).toBe(false);

    notifyNavFailed(new URL("/bags/42", "https://offroast.app"));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));
  });

  it("Profile clears verification code, exits code step, restores focus, and resets allowUnload on nav failure", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    let resolveConfirm!: (value: { data: { ok: boolean } }) => void;
    rawActions.account = {
      ...rawActions.account,
      requestEmailChange: vi.fn().mockResolvedValue({ data: { ok: true } }),
      confirmEmailChange: vi.fn(
        () =>
          new Promise<{ data: { ok: boolean } }>((resolve) => {
            resolveConfirm = resolve;
          }),
      ),
    };

    const user = userEvent.setup();
    render(Profile, { props: { email: "old@example.com" } });

    await user.click(screen.getByRole("button", { name: "Change email" }));
    await user.type(screen.getByLabelText(/New email/), "new@example.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));

    const codeInput = (await screen.findByLabelText(/Code sent to new@example\.com/)) as HTMLInputElement;
    await user.type(codeInput, "ABC123");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Change email" }));
    await vi.waitFor(() => expect(rawActions.account.confirmEmailChange).toHaveBeenCalledWith({ code: "ABC123" }));

    // Unrelated nav failure while confirmEmailChange is in flight keeps the code step active.
    notifyNavFailed(new URL("/stats", "https://offroast.app"));
    await flushMicrotasks();
    expect(screen.getByLabelText(/Code sent to new@example\.com/)).toBeTruthy();

    resolveConfirm({ data: { ok: true } });
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));

    // Offline refresh failure clears code, exits code step, restores focus to Change email, and resets allowUnload.
    notifyNavFailed(new URL("/settings/account", "https://offroast.app"));
    await vi.waitFor(() => expect(screen.queryByLabelText(/Code sent to/)).toBeNull());
    const trigger = screen.getByRole("button", { name: "Change email" });
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(hasUnsavedChanges()).toBe(false);

    // Re-opening email change and typing a new address is guarded again and starts with empty address.
    await user.click(trigger);
    const nextEmailInput = screen.getByLabelText(/New email/) as HTMLInputElement;
    expect(nextEmailInput.value).toBe("");
    await user.type(nextEmailInput, "another@example.com");
    expect(hasUnsavedChanges()).toBe(true);
  });
});
