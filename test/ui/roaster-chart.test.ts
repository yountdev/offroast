import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import RoasterChart from "../../src/components/RoasterChart.svelte";
import { initChart } from "../../src/scripts/chart";

afterEach(cleanup);

it("lets the keyboard follow a roaster link after a touch", async () => {
  const counts = { open: 1, sealed: 0, frozen: 0, empty: 0 };
  const bars = [
    { id: 1, name: "Onyx", total: 1, counts },
    { id: 2, name: "Sey", total: 1, counts },
  ];
  render(RoasterChart, { props: { bars } });
  const stop = initChart();
  screen
    .getByRole("link", { name: /Onyx/ })
    .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
  const link = screen.getByRole("link", { name: /Sey/ });
  link.focus();
  link.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
  stop();
});

it.each([0, 2])("reveals the no-roaster breakdown by keyboard with cutoff %i", async (threshold) => {
  const bars = [{ id: null, name: "No roaster", total: 2, counts: { open: 2, sealed: 0, frozen: 0, empty: 0 } }];
  render(RoasterChart, { props: { bars, threshold } });
  initChart();
  const user = userEvent.setup();
  if (threshold) await user.click(screen.getByText(/Show 1 more roaster/));
  await user.tab();
  const row = screen.getByRole("img", { name: /No roaster/ });
  expect(document.activeElement).toBe(row);
  expect(screen.getByRole("status").textContent).toBe("No roaster: 2 bags (2 open)");
});
