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

const setup = (overrides: Partial<{ id: number; name: string; since: string; today: string }> = {}) =>
  render(DosesBand, { props: { id: 10, name: "Red Fruits", since: "2026-11-16", today: "2026-12-13", ...overrides } });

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

  it("uses the device's date once live, not the server's", async () => {
    vi.setSystemTime(new Date(2026, 11, 14, 0, 30));
    actions.bags.thaw = vi.fn().mockResolvedValue({ error: { message: "Nope." } });
    setup({ since: "2026-12-14", today: "2026-12-13" });
    expect(screen.getByText(/Since Dec 14, 2026 \/ 0 days/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Thaw doses" }));
    expect(actions.bags.thaw).toHaveBeenCalledWith({ id: 10, today: "2026-12-14" });
  });
});
