import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DosesBand from "../../src/components/bags/DosesBand.svelte";
import { actions } from "../helpers/astro-actions";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 13, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = (today = "2026-12-13", since = "2026-11-16") =>
  render(DosesBand, { props: { id: 10, name: "Red Fruits", since, today } });

describe("doses band", () => {
  it("shows when the doses went into the freezer", () => {
    setup();
    expect(screen.getByText("Frozen as doses")).toBeTruthy();
    expect(screen.getByText(/Since Nov 16, 2026 \/ 27 days/)).toBeTruthy();
  });

  it("thaws today and surfaces errors", async () => {
    actions.bags.thaw = vi.fn().mockResolvedValue({ error: { message: "Nope." } });
    setup();
    await fireEvent.click(screen.getByRole("button", { name: "Thaw doses" }));
    expect(actions.bags.thaw).toHaveBeenCalledWith({ id: 10, today: "2026-12-13" });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("uses the device date after mount when serverToday is behind the browser timezone", async () => {
    actions.bags.thaw = vi.fn().mockResolvedValue({ error: { message: "Nope." } });
    setup("2026-12-12", "2026-12-13");
    expect(screen.getByText(/Since Dec 13, 2026 \/ 0 days/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Thaw doses" }));
    expect(actions.bags.thaw).toHaveBeenCalledWith({ id: 10, today: "2026-12-13" });
  });
});
