import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { toast } from "svelte-sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import ToastHost from "../../src/components/ToastHost.svelte";

afterEach(async () => {
  toast.dismiss();
  await tick();
  cleanup();
  vi.useRealTimers();
  document.body.querySelectorAll("[data-test-outside]").forEach((el) => el.remove());
});

function outsideButton() {
  const button = document.createElement("button");
  button.setAttribute("data-test-outside", "");
  document.body.appendChild(button);
  return button;
}

describe("ToastHost keyboard focus pause", () => {
  it("pauses Sonner's auto-close timer while keyboard focus is inside a toast and resumes on blur", async () => {
    vi.useFakeTimers();
    render(ToastHost);
    const outside = outsideButton();

    toast("Undone.", { duration: 4500 });
    await tick();

    const closeBtn = document.querySelector<HTMLButtonElement>("[data-sonner-toaster] [data-close-button]");
    expect(closeBtn).not.toBeNull();

    // Advance partway through the 4500ms duration, then focus inside the toast.
    vi.advanceTimersByTime(2000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();

    closeBtn!.focus();
    await tick();

    // Well past the 4500ms duration, the focused toast must remain open.
    vi.advanceTimersByTime(10000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();

    // Moving focus outside the toaster resumes the remaining ~2500ms timer.
    outside.focus();
    await tick();

    vi.advanceTimersByTime(2000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();

    // Once the remaining time + Sonner's 200ms exit animation elapse, the toast closes.
    vi.advanceTimersByTime(1000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  });

  it("keeps the timer paused when focus moves between controls inside the toaster", async () => {
    vi.useFakeTimers();
    render(ToastHost);

    toast("Saved.", {
      duration: 4500,
      action: { label: "View", onClick: () => {} },
    });
    await tick();

    const actionBtn = document.querySelector<HTMLButtonElement>("[data-sonner-toaster] [data-button]");
    const closeBtn = document.querySelector<HTMLButtonElement>("[data-sonner-toaster] [data-close-button]");
    expect(actionBtn).not.toBeNull();
    expect(closeBtn).not.toBeNull();

    actionBtn!.focus();
    await tick();
    vi.advanceTimersByTime(6000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();

    closeBtn!.focus();
    await tick();
    vi.advanceTimersByTime(6000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();
  });

  it("keeps the timer paused if the pointer leaves while keyboard focus remains inside", async () => {
    vi.useFakeTimers();
    render(ToastHost);

    toast("Undone.", { duration: 4500 });
    await tick();

    const list = document.querySelector<HTMLOListElement>("[data-sonner-toaster]");
    const closeBtn = document.querySelector<HTMLButtonElement>("[data-sonner-toaster] [data-close-button]");
    expect(list).not.toBeNull();
    expect(closeBtn).not.toBeNull();

    closeBtn!.focus();
    await tick();

    list!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 50, clientY: 50 }));
    list!.dispatchEvent(new MouseEvent("mouseleave", { clientX: 200, clientY: 200 }));
    await Promise.resolve();
    await tick();

    vi.advanceTimersByTime(10000);
    await tick();
    expect(document.querySelector("[data-sonner-toast]")).not.toBeNull();
  });
});
