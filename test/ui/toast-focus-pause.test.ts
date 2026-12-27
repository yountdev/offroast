import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dismissToasts, initToastHost, showToast } from "../../src/lib/toast";

let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
  dispose = initToastHost();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  dismissToasts();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

it("pauses toast timers while keyboard focus is inside a toast and resumes on focusout", () => {
  showToast("Undone.");
  const list = document.querySelector<HTMLOListElement>("[data-toast-list]")!;
  const toastEl = list.querySelector<HTMLLIElement>("[data-toast]")!;
  const closeBtn = toastEl.querySelector<HTMLButtonElement>("[data-toast-close]")!;
  const outside = document.createElement("button");
  document.body.appendChild(outside);

  vi.advanceTimersByTime(2000);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  closeBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: outside }));
  vi.advanceTimersByTime(10000);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  closeBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
  vi.advanceTimersByTime(2499);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  vi.advanceTimersByTime(1);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(0);
  outside.remove();
});

it("keeps toast timers paused when focus moves between controls inside the toast list", () => {
  showToast("Saved.", { link: { label: "View", href: "/bags/1" } });
  const list = document.querySelector<HTMLOListElement>("[data-toast-list]")!;
  const actionBtn = list.querySelector<HTMLButtonElement>("[data-toast-action]")!;
  const closeBtn = list.querySelector<HTMLButtonElement>("[data-toast-close]")!;
  const outside = document.createElement("button");
  document.body.appendChild(outside);

  actionBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: outside }));
  vi.advanceTimersByTime(5000);
  actionBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: closeBtn }));
  closeBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: actionBtn }));
  vi.advanceTimersByTime(10000);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  closeBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
  vi.advanceTimersByTime(6000);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(0);
  outside.remove();
});

it("pauses toast timers on pointer hover and resumes on mouseleave", () => {
  showToast("Undone.");
  const list = document.querySelector<HTMLOListElement>("[data-toast-list]")!;

  vi.advanceTimersByTime(1500);
  list.dispatchEvent(new MouseEvent("mouseenter"));
  vi.advanceTimersByTime(10000);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  list.dispatchEvent(new MouseEvent("mouseleave"));
  vi.advanceTimersByTime(2999);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(1);

  vi.advanceTimersByTime(1);
  expect(list.querySelectorAll("[data-toast]")).toHaveLength(0);
});

it("keeps toast list items semantic and creates pre-mounted polite and assertive announcers outside the list", () => {
  const host = document.querySelector("[data-toast-host]")!;
  const list = host.querySelector("[data-toast-list]")!;
  const polite = host.querySelector('[data-toast-live="polite"]')!;
  const assertive = host.querySelector('[data-toast-live="assertive"]')!;

  expect(polite).not.toBeNull();
  expect(assertive).not.toBeNull();
  expect(list.contains(polite)).toBe(false);
  expect(list.contains(assertive)).toBe(false);
  expect(polite.classList.contains("sr-only")).toBe(true);
  expect(polite.getAttribute("role")).toBe("status");
  expect(polite.getAttribute("aria-live")).toBe("polite");
  expect(polite.getAttribute("aria-atomic")).toBe("true");
  expect(assertive.classList.contains("sr-only")).toBe(true);
  expect(assertive.getAttribute("role")).toBe("alert");
  expect(assertive.getAttribute("aria-live")).toBe("assertive");
  expect(assertive.getAttribute("aria-atomic")).toBe("true");

  showToast("El Paraiso opened.", {
    undo: { type: "state", id: 7, state: "sealed", opened_on: null, emptied_on: null },
  });
  showToast("Couldn’t save.", { error: true });

  const items = list.querySelectorAll("[data-toast]");
  expect(items).toHaveLength(2);
  for (const li of items) {
    expect(li.tagName).toBe("LI");
    expect(li.getAttribute("role")).toBeNull();
    expect(li.getAttribute("aria-live")).toBeNull();
    expect(li.getAttribute("aria-atomic")).toBeNull();
  }

  expect(host.querySelectorAll("[data-toast-live]")).toHaveLength(2);
  expect(polite.textContent).toBe("Opened: El Paraiso");
  expect(polite.textContent).not.toContain("Undo");
  expect(polite.textContent).not.toContain("Dismiss notification");
  expect(assertive.textContent).toBe("Error: Couldn’t save.");
});

it("clears and re-applies live-region text on microtask for repeated identical messages", async () => {
  const polite = document.querySelector('[data-toast-live="polite"]')!;
  const assertive = document.querySelector('[data-toast-live="assertive"]')!;

  showToast("Undone.");
  expect(polite.textContent).toBe("Undone.");

  showToast("Undone.");
  expect(polite.textContent).toBe("");
  await Promise.resolve();
  expect(polite.textContent).toBe("Undone.");

  showToast("Couldn’t save.", { error: true });
  expect(assertive.textContent).toBe("Error: Couldn’t save.");
  showToast("Couldn’t save.", { error: true });
  expect(assertive.textContent).toBe("");
  await Promise.resolve();
  expect(assertive.textContent).toBe("Error: Couldn’t save.");

  // A newer message arriving before the microtask completes must not be overwritten.
  showToast("Undone.");
  expect(polite.textContent).toBe("");
  showToast("Saved.");
  expect(polite.textContent).toBe("Saved.");
  await Promise.resolve();
  expect(polite.textContent).toBe("Saved.");
});

it("restores focus to the next remaining toast, previous toast, saved trigger, or #main-content on dismissal", () => {
  const main = document.createElement("main");
  main.id = "main-content";
  main.tabIndex = -1;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.textContent = "Open bag";
  main.appendChild(trigger);
  document.body.appendChild(main);

  showToast("First", { link: { label: "View first", href: "/bags/1" } });
  showToast("Second", { link: { label: "View second", href: "/bags/2" } });
  showToast("Third");

  const getItems = () => [...document.querySelectorAll("[data-toast]")];
  trigger.focus();

  // Focus enters first toast from trigger, then dismisses first toast via close button -> moves to second toast's first control.
  const firstClose = getItems()[0].querySelector("[data-toast-close]") as HTMLButtonElement;
  firstClose.focus();
  firstClose.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: trigger }));
  firstClose.click();

  expect(getItems()).toHaveLength(2);
  expect(document.activeElement).toBe(getItems()[0].querySelector("[data-toast-action]"));

  // Move focus to last remaining toast and dismiss with Escape -> moves to previous remaining toast's first control.
  const lastClose = getItems()[1].querySelector("[data-toast-close]") as HTMLButtonElement;
  lastClose.focus();
  lastClose.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  expect(getItems()).toHaveLength(1);
  expect(document.activeElement).toBe(getItems()[0].querySelector("[data-toast-action]"));

  // Dismiss final remaining toast with Escape -> restores focus to saved trigger.
  (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(getItems()).toHaveLength(0);
  expect(document.activeElement).toBe(trigger);

  // When saved trigger is removed from DOM before dismissal, falls back to #main-content.
  showToast("Fourth");
  const fourthClose = getItems()[0].querySelector("[data-toast-close]") as HTMLButtonElement;
  fourthClose.focus();
  fourthClose.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: trigger }));
  trigger.remove();
  fourthClose.click();

  expect(getItems()).toHaveLength(0);
  expect(document.activeElement).toBe(main);
});

it("restores focus in dismissToasts only when focus is inside a toast", () => {
  const main = document.createElement("main");
  main.id = "main-content";
  main.tabIndex = -1;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.textContent = "Trigger";
  main.appendChild(trigger);
  document.body.appendChild(main);

  // Focus outside toast: dismissToasts leaves focus untouched.
  showToast("Outside focus");
  trigger.focus();
  dismissToasts();
  expect(document.activeElement).toBe(trigger);

  // Focus inside toast: dismissToasts restores focus to saved trigger.
  showToast("Inside focus");
  const closeBtn = document.querySelector("[data-toast-close]") as HTMLButtonElement;
  closeBtn.focus();
  closeBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: trigger }));
  dismissToasts();
  expect(document.activeElement).toBe(trigger);
});

it("does not announce a repeated toast after clearing the host", () => {
  showToast("Saved");
  showToast("Saved");
  dismissToasts();
  vi.runAllTicks();
  expect(document.querySelector('[data-toast-live="polite"]')?.textContent).toBe("");
});
