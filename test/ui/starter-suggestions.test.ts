import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { pickerLists, type PickerOption } from "../../src/components/bags/types";
import type { Options } from "../../src/lib/db/options";
import Harness from "./PickerHarness.svelte";

afterEach(cleanup);

const varieties = (...names: string[]) =>
  pickerLists({
    roasters: [],
    origins: [],
    producers: [],
    farms: [],
    regions: [],
    tags: names.map((name, id) => ({ id, name, kind: "varietal", family: null, bags: 1 })),
  } satisfies Options).varietals;

function setup(options: PickerOption[], value: string[] = []) {
  render(Harness, { props: { options, multiple: true, value } });
  const input = screen.getByRole("combobox");
  return {
    user: userEvent.setup(),
    input,
    shown: () => screen.queryAllByRole("option").map((o) => o.textContent?.trim()),
    value: () => JSON.parse(screen.getByTestId("value").textContent ?? "null"),
  };
}

it("adds a suggestion like a saved choice, and still takes anything else", async () => {
  const { user, input, shown, value } = setup(varieties());
  await user.click(input);
  expect(shown()).toHaveLength(20);
  await user.type(input, "pacam");
  expect(shown()).toEqual(["Pacamara", "Add “pacam”"]);
  await user.keyboard("{Enter}");
  await user.type(input, "wush wush,");
  expect(value()).toEqual(["Pacamara", "wush wush"]);
});

it("finds a suggestion by another spelling, and leaves the typed one available", async () => {
  const { user, input, shown, value } = setup(varieties());
  await user.type(input, "Geisha");
  expect(shown()).toEqual(["Gesha", "Add “Geisha”"]);
  await user.tab();
  expect(value()).toEqual(["Geisha"]);
  await user.click(input);
  expect(shown()).not.toContain("Gesha");
});

it("lists the person's own entries first, even past the limit", async () => {
  const own = Array.from({ length: 40 }, (_, i) => `Own ${i} Bourbon`);
  const { user, input, shown } = setup(varieties(...own));
  await user.click(input);
  expect(shown()).toEqual(own);
  await user.type(input, "bour");
  expect(shown().slice(0, 40)).toEqual(own);
});

it("puts an exact match first", async () => {
  const { user, input, value } = setup(varieties("Orange Bourbon"));
  await user.type(input, "bourbon{Enter}");
  expect(value()).toEqual(["Bourbon"]);
});
