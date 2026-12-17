import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { flushSync } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import Harness from "./PickerHarness.svelte";

afterEach(cleanup);

const notes = [
  { name: "Blackcurrant", tone: "purple" },
  { name: "Black tea", tone: "blue" },
  { name: "Plum", tone: "purple" },
  { name: "Jasmine", tone: "pink" },
];

const setup = (props: Record<string, unknown>) => {
  const user = userEvent.setup();
  const result = render(Harness, { props: { options: notes, value: null, ...props } });
  const input = screen.getByRole("combobox");
  const value = () => JSON.parse(screen.getByTestId("value").textContent ?? "null");
  return { user, input, value, ...result };
};

describe("Picker, many values", () => {
  it("filters as you type and adds with Enter, keeping the stored spelling", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "bla");
    const options = screen.getAllByRole("option").map((o) => o.textContent?.trim());
    expect(options).toEqual(["Blackcurrant", "Black tea", "Add “bla”"]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(value()).toEqual(["Black tea"]);
    await user.type(input, "plum{Enter}");
    expect(value()).toEqual(["Black tea", "Plum"]);
  });

  it("creates a new value and never adds one twice", async () => {
    const { user, input, value } = setup({ multiple: true, value: ["Plum"] });
    await user.type(input, "Yuzu{Enter}");
    await user.type(input, "PLUM{Enter}");
    expect(value()).toEqual(["Plum", "Yuzu"]);
    expect(screen.queryByText("Add “PLUM”")).toBeNull();
  });

  it("adds on comma and on leaving the field, and removes with Backspace or the x", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "Jasmine,Lychee");
    await user.tab();
    expect(value()).toEqual(["Jasmine", "Lychee"]);
    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(value()).toEqual(["Jasmine"]);
    await user.click(screen.getByRole("button", { name: "Remove Jasmine" }));
    expect(value()).toEqual([]);
  });

  it("hides chosen values from the list and notes duplicates or truncation", async () => {
    const { user, input } = setup({ multiple: true, value: ["Plum"] });
    await user.click(input);
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).not.toContain("Plum");
    await user.type(input, "plum");
    expect(screen.getByText("Already added")).toBeTruthy();

    cleanup();
    const many = Array.from({ length: 45 }, (_, i) => ({ name: `Note ${i + 1}`, tone: null }));
    const big = setup({ multiple: true, value: [], options: many });
    await big.user.click(big.input);
    expect(screen.getAllByRole("option")).toHaveLength(40);
    expect(screen.getByText("Showing 40 of 45 — type to filter")).toBeTruthy();
  });

  it("cancels typed text on Escape without inserting items on closed Enter or blur", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "typo");
    await user.keyboard("{Escape}{Enter}");
    expect(value()).toEqual([]);
    await user.tab();
    expect(value()).toEqual([]);
  });
});

describe("Picker, one value", () => {
  it("restores the prior value on Escape so blur does not commit canceled text", async () => {
    const { user, input, value } = setup({ value: "Jasmine" });
    await user.clear(input);
    await user.type(input, "Wrong");
    await user.keyboard("{Escape}");
    await user.tab();
    expect(value()).toBe("Jasmine");
  });

  it("picks from the list, takes typed text on blur, and clears", async () => {
    const { user, input, value } = setup({ value: null });
    await user.type(input, "jas");
    await user.click(screen.getByRole("option", { name: "Jasmine" }));
    expect(value()).toBe("Jasmine");

    await user.clear(input);
    await user.type(input, "black TEA");
    await user.tab();
    expect(value()).toBe("Black tea");

    await user.clear(input);
    await user.type(input, "New Roaster");
    await user.tab();
    expect(value()).toBe("New Roaster");

    await user.click(screen.getByRole("button", { name: "Clear Test" }));
    flushSync();
    expect(value()).toBeNull();
  });
});
