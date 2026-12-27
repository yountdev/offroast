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
