import { cleanup, render } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import ToastHost from "../../src/components/ToastHost.svelte";

afterEach(() => {
  cleanup();
  document.body.querySelectorAll("[data-test-toaster]").forEach((el) => el.remove());
});

function fakeToaster() {
  const list = document.createElement("ol");
  list.setAttribute("data-sonner-toaster", "");
  list.setAttribute("data-test-toaster", "");
  const button = document.createElement("button");
  list.appendChild(button);
  document.body.appendChild(list);
  return { list, button };
}

it("pauses toast timers while keyboard focus is inside a toast", () => {
  render(ToastHost);
  const { list, button } = fakeToaster();
  const outside = document.createElement("button");
  document.body.appendChild(outside);
  const enter = vi.fn();
  const leave = vi.fn();
  list.addEventListener("mouseenter", enter);
  list.addEventListener("mouseleave", leave);

  button.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: outside }));
  expect(enter).toHaveBeenCalledTimes(1);

  button.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
  expect(leave).toHaveBeenCalledTimes(1);
  outside.remove();
});
