import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import DosesBand from "../../src/components/bags/DosesBand.svelte";
import { actions } from "../helpers/astro-actions";

afterEach(cleanup);

const setup = () => render(DosesBand, { props: { id: 10, name: "Red Fruits", since: "2026-11-16", today: "2026-12-13" } });

describe("doses band", () => {
  it("shows when the doses went into the freezer", () => {
    setup();
    expect(screen.getByText("Frozen in single doses")).toBeTruthy();
    expect(screen.getByText(/Since Nov 16, 2026 \/ 27 days/)).toBeTruthy();
  });

  it("thaws on a chosen date bounded by the freeze start and today", async () => {
    actions.bags.thaw = vi.fn().mockResolvedValue({ error: { message: "Nope." } });
    setup();
    await fireEvent.click(screen.getByRole("button", { name: "Thaw on another date…" }));
    const input = screen.getByLabelText("Thaw date") as HTMLInputElement;
    expect([input.min, input.max]).toEqual(["2026-11-16", "2026-12-13"]);
    await fireEvent.input(input, { target: { value: "2026-12-01" } });
    await fireEvent.click(screen.getByRole("button", { name: "Thaw on Dec 1, 2026" }));
    expect(actions.bags.thaw).toHaveBeenCalledWith({ id: 10, today: "2026-12-01" });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("won't thaw with an empty date", async () => {
    setup();
    await fireEvent.click(screen.getByRole("button", { name: "Thaw on another date…" }));
    await fireEvent.input(screen.getByLabelText("Thaw date"), { target: { value: "" } });
    const button = screen.getByRole("button", { name: "Thaw doses" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});
