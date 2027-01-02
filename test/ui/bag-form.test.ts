import { installNavigation } from "../../src/lib/client";
import { canLeaveDemo, hasUnsavedChanges } from "../../src/lib/unsaved";
import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import BagForm from "../../src/components/bags/BagForm.svelte";
import { NEW_BAG, type PickerLists } from "../../src/components/bags/types";
import { withFakeTimers } from "../helpers/timing";

afterEach(cleanup);

const lists: PickerLists = {
  roasters: [{ name: "Shoebox" }],
  origins: [{ name: "Kenya" }, { name: "Colombia" }],
  regions: [
    { name: "Nyeri", origin: "Kenya" },
    { name: "Kirinyaga", origin: "Kenya" },
    { name: "Huila", origin: "Colombia" },
    { name: "Sidama", origin: null },
  ],
  producers: [{ name: "Juan Peña" }],
  farms: [{ name: "Finca El Paraiso" }],
  processing: [{ name: "Washed" }],
  varietals: [],
  tasting_notes: [{ name: "Blackcurrant", tone: "purple" }],
};

const setup = (frozen = false, agtron = false, rest = true) => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: { initial: NEW_BAG, lists, today: "2026-12-10", frozen, agtron, rest, submitLabel: "Add bag", submit },
  });
  return { user: userEvent.setup(), submit };
};

it("submits New bag defaults with picked values", async () => {
  const { user, submit } = setup();
  await user.type(screen.getByLabelText("Name"), "  Kamwangi AA ");
  await user.type(screen.getByRole("combobox", { name: "Roaster" }), "shoe");
  await user.keyboard("{Enter}");
  await user.type(screen.getByRole("combobox", { name: "Tasting notes" }), "black{Enter}");
  await user.click(screen.getByText("Open"));
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith({
    ...NEW_BAG,
    name: "Kamwangi AA",
    state: "open",
    roaster: "Shoebox",
    roast_level: "ultralight",
    tasting_notes: ["Blackcurrant"],
  });
});

it("colors a new tasting note by its family", async () => {
  const { user } = setup();
  await user.type(screen.getByRole("combobox", { name: "Tasting notes" }), "Mango{Enter}Petrichor{Enter}");
  const chip = (name: string) => screen.getByText(name).closest(".chip")!;
  expect(chip("Mango").className).toContain("tone-yellow");
  expect(chip("Petrichor").className).toContain("chip-plain");
});

it("fills in a known roaster's level and follows roaster changes until a level is picked", async () => {
  const { user } = setup();
  const roaster = screen.getByRole("combobox", { name: "Roaster" });
  const level = screen.getByLabelText("Roast level") as HTMLInputElement;
  await user.type(roaster, "shoe{Enter}");
  expect(level.value).toBe("ultralight");
  expect(screen.getByText("Typical for Shoebox. Sets the rest window.")).toBeTruthy();
  await user.clear(roaster);
  await user.type(roaster, "Sey Coffee{Enter}");
  expect(level.value).toBe("extralight");
  expect((screen.getByLabelText("Rest (days)") as HTMLInputElement).placeholder).toBe("e.g. 14");
  expect(screen.getByText(/Sey Coffee suggests 14 days/)).toBeTruthy();
  await user.selectOptions(level, "light");
  await user.clear(roaster);
  await user.type(roaster, "shoe{Enter}");
  expect(level.value).toBe("light");
});

it("asks before adding a bag without a roast date, and can freeze it on arrival", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: { initial: NEW_BAG, lists, today: "2026-12-10", adding: true, submitLabel: "Add bag", submit },
  });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "Kamwangi AA");
  await user.click(screen.getByLabelText("Freeze on arrival"));
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);
  const roastDate = screen.getByLabelText("Roast date");
  const statusRegions = screen.getAllByRole("status");
  expect(statusRegions.some((el) => /can’t count/.test(el.textContent ?? ""))).toBe(true);
  for (const statusRegion of statusRegions) {
    expect(within(statusRegion).queryAllByRole("button")).toEqual([]);
  }
  const describedByText = (roastDate.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
  expect(describedByText).toMatch(/Recommended/);
  expect(describedByText).toMatch(/can’t count/);
  expect(describedByText).not.toMatch(/Add date|Save anyway/);
  expect(document.activeElement).toBe(roastDate);
  await user.click(screen.getByRole("button", { name: "Save anyway" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ roast_date: null, frozen: true }));
  expect(screen.getAllByRole("status").some((el) => /can’t count/.test(el.textContent ?? ""))).toBe(false);

  submit.mockClear();
  await user.click(screen.getByText("Empty"));
  expect(screen.queryByLabelText("Freeze on arrival")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith(expect.not.objectContaining({ frozen: true }));
});

it("shows origin, caffeine, and product URL fields directly without collapsing them", () => {
  const { container } = render(BagForm, {
    props: { initial: NEW_BAG, lists, today: "2026-12-10", submitLabel: "Add bag", submit: vi.fn() },
  });
  expect(container.querySelector("details")).toBeNull();
  expect(screen.getByRole("combobox", { name: "Region" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Producer" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Farm or station" })).toBeTruthy();
  expect(screen.getByRole("group", { name: "Caffeine" })).toBeTruthy();
  expect(screen.getByLabelText("Product URL")).toBeTruthy();
});

it("leaves a bag's own level alone when the roaster changes", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: { initial: { ...NEW_BAG, roast_level: "medium" }, lists, today: "2026-12-10", submitLabel: "Save", submit },
  });
  const user = userEvent.setup();
  await user.type(screen.getByRole("combobox", { name: "Roaster" }), "shoe{Enter}");
  expect((screen.getByLabelText("Roast level") as HTMLInputElement).value).toBe("medium");
});

it("asks for a name and a whole number of grams", async () => {
  const { user, submit } = setup();
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(
    screen
      .getAllByRole("alert")
      .map((el) => el.textContent)
      .filter(Boolean),
  ).toEqual(["Give the bag a name."]);
  await user.type(screen.getByLabelText("Name"), "X");
  const amount = screen.getByLabelText("Weight (g)");
  await user.clear(amount);
  await user.type(amount, "12.5");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(
    screen
      .getAllByRole("alert")
      .map((el) => el.textContent)
      .filter(Boolean),
  ).toEqual(["Weight needs to be a whole number of grams."]);
  expect(submit).not.toHaveBeenCalled();
});

it("hides the state choice for a frozen bag", () => {
  setup(true);
  expect(screen.getByText("Frozen. Thaw it to change the state.")).toBeTruthy();
  expect(screen.queryByText("Sealed")).toBeNull();
});

it("sets aria-invalid and focuses offending field on validation error, clearing on edit", async () => {
  const { user } = setup();
  const name = screen.getByLabelText("Name");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(name);

  await user.type(name, "A");
  expect(name.getAttribute("aria-invalid")).toBeNull();
  expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);
});

it("hides Agtron unless it is turned on, keeping the stored value", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Gesha", agtron: 98 },
      lists,
      today: "2026-12-10",
      submitLabel: "Save",
      submit,
    },
  });
  expect(screen.queryByLabelText("Agtron (ground)")).toBeNull();
  await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ agtron: 98 }));
});

it("hides Rest (days) and rest window wording while rest windows are off, keeping the stored value", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Gesha", rest_days: 30 },
      lists,
      today: "2026-12-10",
      submitLabel: "Save",
      submit,
    },
  });
  expect(screen.queryByLabelText("Rest (days)")).toBeNull();
  expect(screen.queryByText(/rest window/i)).toBeNull();
  await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ rest_days: 30 }));
});

it("prompts for a roast level when Rest (days) is entered without one and applies Agtron suggestion", async () => {
  const { user, submit } = setup(false, true);
  await user.type(screen.getByLabelText("Name"), "Gesha");
  await user.type(screen.getByLabelText("Rest (days)"), "30");
  expect(screen.getByText(/Choose a roast level above/i)).toBeTruthy();

  await user.type(screen.getByLabelText("Agtron (ground)"), "102");
  await user.click(screen.getByRole("button", { name: "Use it" }));
  expect(screen.getByLabelText("Roast level")).toHaveProperty("value", "light");
  expect(screen.queryByText(/Choose a roast level above/i)).toBeNull();

  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ roast_level: "light", agtron: 102, rest_days: 30 }));
});

it("applies weight presets and Today roast-date shortcut with aria-pressed state", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: { initial: NEW_BAG, lists, today: "2026-12-10", adding: true, submitLabel: "Add bag", submit },
  });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "El Paraiso");
  const w250 = screen.getByRole("button", { name: "250g" });
  const todayBtn = screen.getByRole("button", { name: "Today" });
  expect(w250.getAttribute("aria-pressed")).toBe("false");
  expect(todayBtn.getAttribute("aria-pressed")).toBe("false");
  await user.click(w250);
  await user.click(todayBtn);
  expect(w250.getAttribute("aria-pressed")).toBe("true");
  expect(todayBtn.getAttribute("aria-pressed")).toBe("true");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "El Paraiso",
      amount_g: 250,
      roast_date: "2026-12-10",
    }),
  );
});

it("guards unsaved changes on Cancel and allows unload during successful submit", async () => {
  const navigateMock = vi.fn().mockResolvedValue(undefined);
  installNavigation(navigateMock);
  const unloadPreventedDuringSubmit: boolean[] = [];
  const submit = vi.fn(async () => {
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    unloadPreventedDuringSubmit.push(ev.defaultPrevented);
    return null;
  });
  try {
    render(BagForm, {
      props: { initial: NEW_BAG, lists, today: "2026-12-10", submitLabel: "Add bag", submit, cancelHref: "/" },
    });
    const user = userEvent.setup();

    // Clean form cancels immediately
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/", undefined);

    // Remount after navigation to exercise dirty-form unload guard and discard confirmation
    cleanup();
    render(BagForm, {
      props: { initial: NEW_BAG, lists, today: "2026-12-10", submitLabel: "Add bag", submit, cancelHref: "/" },
    });

    // Dirty form blocks beforeunload and asks before discarding
    await user.type(screen.getByLabelText("Name"), "Gesha");
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add bag" })).toBeNull();
    expect(navigateMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();

    // Successful submit does not trigger beforeunload
    await user.click(screen.getByRole("button", { name: "Add bag" }));
    expect(unloadPreventedDuringSubmit).toEqual([false]);
  } finally {
    installNavigation(async () => {});
  }
});

it("suggests regions for the chosen origin and autofills producer and farm", async () => {
  const { user, submit } = setup();
  await user.type(screen.getByLabelText("Name"), "Kamwangi AA");
  await user.type(screen.getByRole("combobox", { name: "Origin" }), "Kenya{Enter}");
  await user.click(screen.getByRole("combobox", { name: "Region" }));
  const offered = within(screen.getByRole("listbox", { name: "Region" }))
    .getAllByRole("option")
    .map((o) => o.textContent?.trim());
  expect(offered).toEqual(["Nyeri", "Kirinyaga", "Sidama"]);
  await user.type(screen.getByRole("combobox", { name: "Region" }), "nyeri{Enter}");
  await user.type(screen.getByRole("combobox", { name: "Producer" }), "juan peña");
  await user.tab();
  await user.type(screen.getByRole("combobox", { name: "Farm or station" }), "Kamwangi factory");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ origin: "Kenya", region: "Nyeri", producer: "Juan Peña", farm: "Kamwangi factory" }),
  );
});

it("clears a region that doesn't belong to the new origin", async () => {
  const { user } = setup();
  const origin = screen.getByRole("combobox", { name: "Origin" });
  const region = screen.getByRole("combobox", { name: "Region" }) as HTMLInputElement;
  await user.type(origin, "Kenya{Enter}");
  await user.type(region, "Nyeri{Enter}");
  await user.clear(origin);
  await user.type(origin, "Colombia{Enter}");
  expect(region.value).toBe("");
});

it("keeps the region when the origin is cleared and picked again", async () => {
  const { user } = setup();
  const region = screen.getByRole("combobox", { name: "Region" }) as HTMLInputElement;
  await user.type(screen.getByRole("combobox", { name: "Origin" }), "Kenya{Enter}");
  await user.type(region, "Nyeri{Enter}");
  await user.click(screen.getByRole("button", { name: "Clear Origin" }));
  expect(region.value).toBe("Nyeri");
  await user.type(screen.getByRole("combobox", { name: "Origin" }), "Kenya{Enter}");
  expect(region.value).toBe("Nyeri");
});

it("keeps a dirty demo draft and restores its URL when navigation is canceled", async () => {
  const { user } = setup();
  const original = location.href;
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  try {
    expect(canLeaveDemo()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Name"), "Draft");
    const oldURL = new URL("/demo#/add", original).href;
    history.replaceState(null, "", "/demo#/board");
    expect(canLeaveDemo(new HashChangeEvent("hashchange", { oldURL }))).toBe(false);
    expect(location.href).toBe(oldURL);
    expect(screen.getByDisplayValue("Draft")).toBeTruthy();
    confirm.mockReturnValue(true);
    expect(canLeaveDemo()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Add bag" }));
    expect(canLeaveDemo()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    history.replaceState(null, "", original);
  }
});

it("offers the most recently added roast date as a quick preset, hides in edit mode, and handles edge cases", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      lastRoastDate: "2026-12-12",
      adding: true,
      submitLabel: "Add bag",
      submit,
    },
  });
  const user = userEvent.setup();
  const roastDate = screen.getByLabelText("Roast date") as HTMLInputElement;
  const lastBtn = screen.getByRole("button", { name: /Last bag: Dec 12/ });
  const todayBtn = screen.getByRole("button", { name: "Today" });
  expect(lastBtn.closest("[role='group']")?.getAttribute("aria-label")).toBe("Roast date presets");

  await user.click(lastBtn);
  expect(roastDate.value).toBe("2026-12-12");
  expect(lastBtn.getAttribute("aria-pressed")).toBe("true");
  expect(todayBtn.getAttribute("aria-pressed")).toBe("false");

  await user.click(todayBtn);
  expect(roastDate.value).toBe("2026-12-16");
  expect(todayBtn.getAttribute("aria-pressed")).toBe("true");
  expect(lastBtn.getAttribute("aria-pressed")).toBe("false");

  await user.click(screen.getByRole("button", { name: "Clear roast date" }));
  expect(roastDate.value).toBe("");
  expect(document.activeElement).toBe(roastDate);

  // Cross-year date includes the year
  cleanup();
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-01-03",
      lastRoastDate: "2025-12-28",
      adding: true,
      submitLabel: "Add bag",
      submit,
    },
  });
  expect(screen.getByRole("button", { name: /Last bag: Dec 28, 2025/ })).toBeTruthy();

  // Hidden when equal to today or in the future
  cleanup();
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      lastRoastDate: "2026-12-16",
      adding: true,
      submitLabel: "Add bag",
      submit,
    },
  });
  expect(screen.queryByRole("button", { name: /^Last bag:/ })).toBeNull();

  cleanup();
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      lastRoastDate: "2026-12-17",
      adding: true,
      submitLabel: "Add bag",
      submit,
    },
  });
  expect(screen.queryByRole("button", { name: /^Last bag:/ })).toBeNull();

  // Edit mode (adding: false) omits roast-date presets entirely
  cleanup();
  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, roast_date: "2026-12-01" },
      lists,
      today: "2026-12-16",
      adding: false,
      submitLabel: "Save changes",
      submit,
    },
  });
  expect(screen.queryByRole("group", { name: "Roast date presets" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
});

it("clears roast-date validation error and stale askRoastDate prompt when a preset is clicked", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      lastRoastDate: "2026-12-12",
      adding: true,
      submitLabel: "Add bag",
      submit,
    },
  });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "Kamwangi AA");

  // Trigger future roast-date validation error, then clear via preset click
  const roastDate = screen.getByLabelText("Roast date") as HTMLInputElement;
  await user.type(roastDate, "2026-12-20");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(
    screen
      .getAllByRole("alert")
      .map((el) => el.textContent)
      .filter(Boolean),
  ).toEqual([expect.stringMatching(/future/)]);
  await user.click(screen.getByRole("button", { name: /Last bag: Dec 12/ }));
  expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);
  expect(roastDate.getAttribute("aria-invalid")).toBeNull();

  // Trigger askRoastDate, pick Today, then Clear: prompt should NOT pop back unprompted
  await user.click(screen.getByRole("button", { name: "Clear roast date" }));
  expect(document.activeElement).toBe(roastDate);
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);
  expect(screen.getByRole("button", { name: "Save anyway" })).toBeTruthy();
  expect(screen.getAllByRole("status").some((el) => /can’t count/.test(el.textContent ?? ""))).toBe(true);
  await user.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
  expect(screen.getAllByRole("status").some((el) => /can’t count/.test(el.textContent ?? ""))).toBe(false);
  await user.click(screen.getByRole("button", { name: "Clear roast date" }));
  expect(document.activeElement).toBe(roastDate);
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
  expect(screen.getAllByRole("status").some((el) => /can’t count/.test(el.textContent ?? ""))).toBe(false);
});

it("wires aria-invalid and aria-describedby on Order Seller and Shipping/Tax/Discount errors", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Gesha", roast_date: "2026-12-01" },
      lists,
      today: "2026-12-10",
      pricing: { orders: [], subscriptions: [], sellers: ["Sey"] },
      submitLabel: "Add bag",
      submit,
    },
  });
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText("Order"), "new");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  const seller = screen.getByRole("combobox", { name: "Seller" });
  expect(seller.getAttribute("aria-invalid")).toBe("true");
  expect(seller.getAttribute("aria-required")).toBe("true");
  const sellerDescribed = (seller.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
  expect(sellerDescribed).toMatch(/Required/);
  expect(sellerDescribed).toMatch(/shop or roaster/);

  await user.type(seller, "Sey{Enter}");
  await user.type(screen.getByLabelText("Total charged ($)"), "40");
  await user.type(screen.getByLabelText("Shipping ($)"), "abc");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  const shipping = screen.getByLabelText("Shipping ($)");
  expect(shipping.getAttribute("aria-invalid")).toBe("true");
  const extraErrId = shipping.getAttribute("aria-describedby");
  expect(extraErrId).toBeTruthy();
  expect(document.getElementById(extraErrId!)?.textContent).toMatch(/Shipping needs/);
});

it("restores and clears a saved sessionStorage draft when draftKey is set", async () => {
  const key = "offroast:test-draft";
  sessionStorage.removeItem(key);
  const submit = vi.fn(async () => null);
  const { container: initialContainer } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      draftKey: key,
      submitLabel: "Add bag",
      submit,
    },
  });
  const initialLiveStatus = initialContainer.querySelector(
    'span[role="status"][aria-live="polite"][aria-atomic="true"]',
  );
  expect(initialLiveStatus).toBeTruthy();
  expect(initialLiveStatus?.textContent).toBe("");
  expect(initialLiveStatus?.querySelector("button")).toBeNull();

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "Saved Draft");
  await user.click(screen.getByRole("button", { name: "Today" }));
  await vi.waitFor(() => {
    expect(sessionStorage.getItem(key)).toContain("Saved Draft");
  });

  cleanup();
  const { container } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      draftKey: key,
      submitLabel: "Add bag",
      submit,
    },
  });
  const liveStatus = container.querySelector(
    'span[role="status"][aria-live="polite"][aria-atomic="true"]',
  ) as HTMLElement;
  expect(liveStatus).toBeTruthy();
  expect(liveStatus.textContent).toBe("Unfinished bag restored.");
  expect(liveStatus.querySelector("button")).toBeNull();
  for (const statusRegion of screen.getAllByRole("status")) {
    expect(within(statusRegion).queryAllByRole("button")).toEqual([]);
  }

  const clearDraftBtn = screen.getByRole("button", { name: "Clear draft" });
  expect(clearDraftBtn.closest('[role="status"]')).toBeNull();
  expect(clearDraftBtn.parentElement?.textContent).toContain("Unfinished bag restored.");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Saved Draft");
  expect((screen.getByLabelText("Roast date") as HTMLInputElement).value).toBe("2026-12-16");

  await user.click(clearDraftBtn);
  expect(screen.getByText("Clear restored draft?")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Yes, clear" }).closest('[role="status"]')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));
  await user.click(screen.getByRole("button", { name: "Keep" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Clear draft" }));
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Saved Draft");

  await user.click(screen.getByRole("button", { name: "Clear draft" }));
  await user.click(screen.getByRole("button", { name: "Yes, clear" }));
  const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
  expect(nameInput.value).toBe("");
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(liveStatus.textContent).toBe("Draft cleared.");
  expect(document.activeElement).toBe(nameInput);

  await user.type(nameInput, "Fresh Bag");
  expect(liveStatus.textContent).toBe("");

  // When coffeeName is false, clearing a draft restores focus to the first identityBox input.
  cleanup();
  const namelessKey = "offroast:test-draft-nameless";
  sessionStorage.setItem(namelessKey, JSON.stringify({ values: { roaster: "Shoebox" } }));
  const { container: namelessContainer } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      coffeeName: false,
      draftKey: namelessKey,
      submitLabel: "Add bag",
      submit,
    },
  });
  const namelessStatus = namelessContainer.querySelector(
    'span[role="status"][aria-live="polite"][aria-atomic="true"]',
  ) as HTMLElement;
  expect(namelessStatus).toBeTruthy();
  expect(namelessStatus.textContent).toBe("Unfinished bag restored.");
  expect(namelessStatus.querySelector("button")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Clear draft" }));
  await user.click(screen.getByRole("button", { name: "Yes, clear" }));
  expect(namelessStatus.textContent).toBe("Draft cleared.");
  expect(sessionStorage.getItem(namelessKey)).toBeNull();
  const roasterInput = screen.getByRole("combobox", { name: "Roaster" });
  expect(document.activeElement).toBe(roasterInput);
  expect(document.activeElement?.closest("nav")).toBeNull();
});

it("shows all validation errors at once, awaits DOM attributes before focus, and links helper hints", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: { initial: NEW_BAG, lists, today: "2026-12-16", rest: true, adding: true, submitLabel: "Add bag", submit },
  });
  const user = userEvent.setup();
  const amount = screen.getByLabelText("Weight (g)");
  await user.clear(amount);
  await user.type(amount, "0");
  await user.click(screen.getByRole("button", { name: "Add bag" }));

  const alerts = screen.getAllByRole("alert").map((el) => el.textContent);
  expect(alerts).toContain("Give the bag a name.");
  expect(alerts).toContain("Weight needs to be a whole number of grams.");
  expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBe("true");
  expect(amount.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByLabelText("Roast level").getAttribute("aria-describedby")).toBeTruthy();
});

it("supports Save & add another without invoking the primary redirect submit", async () => {
  const submit = vi.fn(async () => null);
  const submitAndAddAnother = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Lot 42", roast_date: "2026-12-12" },
      lists,
      today: "2026-12-16",
      adding: true,
      submitLabel: "Add bag",
      submit,
      submitAndAddAnother,
    },
  });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Save & add another" }));
  expect(submitAndAddAnother).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it("renders section navigation with jump links, required-field markers, and error state", async () => {
  const submit = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      rest: true,
      pricing: { orders: [], subscriptions: [], sellers: ["Sey"] },
      submitLabel: "Add bag",
      submit,
    },
  });
  const user = userEvent.setup();
  const nav = screen.getByRole("navigation", { name: "Form sections" });
  const navLabels = within(nav)
    .getAllByRole("button")
    .map((b) => b.querySelector("span")?.textContent);
  expect(navLabels).toEqual(["Bag", "Origin", "Coffee", "Roast & rest", "Order & price"]);
  const navButton = (name: string) => within(nav).getByRole("button", { name: new RegExp(`^${name}`) });
  expect(navButton("Bag").textContent).toContain("Required");
  expect(navButton("Bag").textContent).not.toContain("·");
  expect(navButton("Bag").textContent).toContain("needs a required field");
  expect(navButton("Bag").querySelector('[class*="border-[1.5px]"]')).toBeNull();
  expect(navButton("Origin").textContent?.trim()).toBe("Origin");

  const originBtn = within(nav).getByRole("button", { name: "Origin" });
  await user.click(originBtn);
  expect(originBtn.getAttribute("aria-current")).toBe("location");

  // Validation error marks the Bag section in the nav
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(navButton("Bag").textContent).toContain("has an error");

  await user.type(screen.getByRole("textbox", { name: /Name/ }), "Kamwangi");
  expect(navButton("Bag").textContent).toContain("required fields filled");
  expect(navButton("Bag").textContent).not.toContain("Required");
  expect(navButton("Bag").querySelector('[data-icon="check"]')).toBeTruthy();

  // A new order adds required fields to its section
  await user.selectOptions(screen.getByRole("combobox", { name: "Order" }), "new");
  expect(navButton("Order & price").textContent).toContain("Required");
  expect(navButton("Order & price").textContent).toContain("needs a required field");

  // Nameless mode orders Coffee and Sourcing first
  cleanup();
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      coffeeName: false,
      rest: false,
      submitLabel: "Add bag",
      submit,
    },
  });
  const namelessLabels = within(screen.getByRole("navigation", { name: "Form sections" }))
    .getAllByRole("button")
    .map((b) => b.querySelector("span")?.textContent);
  expect(namelessLabels).toEqual(["Coffee", "Sourcing", "Bag"]);
  const namelessNav = within(screen.getByRole("navigation", { name: "Form sections" }));
  expect(namelessNav.getByRole("button", { name: /^Coffee/ }).textContent).toContain("needs a required field");
  await user.type(screen.getByRole("combobox", { name: "Region" }), "Kirinyaga{Enter}");
  expect(namelessNav.getByRole("button", { name: /^Coffee/ }).textContent).toContain("required fields filled");
  expect(screen.getByRole("combobox", { name: "Roast level" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Roast" })).toBeNull();
});

it("allows the sticky action bar and discard confirmation buttons to wrap on narrow viewports", async () => {
  const submit = vi.fn(async () => null);
  const submitAndAddAnother = vi.fn(async () => null);
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      submitLabel: "Add bag",
      submit,
      submitAndAddAnother,
      cancelHref: "/",
    },
  });
  const user = userEvent.setup();

  const primaryBtn = screen.getByRole("button", { name: "Add bag" });
  const anotherBtn = screen.getByRole("button", { name: "Save & add another" });
  const cancelBtn = screen.getByRole("button", { name: "Cancel" });
  const actionRow = primaryBtn.parentElement!;
  const stickyBar = actionRow.parentElement!.parentElement!;

  expect(stickyBar.className).toContain("min-w-0");
  expect(actionRow.className).toContain("flex-wrap");
  expect(actionRow.className).not.toContain("max-sm:flex-nowrap");
  for (const btn of [primaryBtn, anotherBtn, cancelBtn]) {
    expect(btn.className).not.toContain("whitespace-nowrap");
  }

  // Trigger discard confirmation and verify its buttons are grouped in a non-wrapping row without whitespace-nowrap
  await user.type(screen.getByLabelText("Name"), "Gesha");
  await user.click(cancelBtn);
  const prompt = screen.getByText("Discard unsaved changes?");
  const discardBtn = screen.getByRole("button", { name: "Discard" });
  const keepEditingBtn = screen.getByRole("button", { name: "Keep editing" });
  const buttonGroup = discardBtn.parentElement!;
  expect(keepEditingBtn.parentElement).toBe(buttonGroup);
  expect(buttonGroup).not.toBe(prompt.parentElement);
  expect(buttonGroup.parentElement).toBe(prompt.parentElement);
  expect(buttonGroup.className).toContain("flex-nowrap");
  expect(prompt.parentElement!.className).toContain("max-sm:flex-col");
  expect(prompt.parentElement!.className).toContain("max-sm:items-stretch");
  expect(discardBtn.className).toContain("max-sm:flex-1");
  expect(keepEditingBtn.className).toContain("max-sm:flex-1");
  expect(discardBtn.className).not.toContain("whitespace-nowrap");
  expect(keepEditingBtn.className).not.toContain("whitespace-nowrap");

  // Keep editing receives focus and Escape dismisses confirmation back to Cancel
  expect(document.activeElement).toBe(keepEditingBtn);
  await user.keyboard("{Escape}");
  expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
});

it("does not recreate IntersectionObserver across keystrokes when section keys stay stable", async () => {
  let constructorCalls = 0;
  let disconnectCalls = 0;

  class MockIntersectionObserver {
    constructor() {
      constructorCalls += 1;
    }
    observe() {}
    unobserve() {}
    disconnect() {
      disconnectCalls += 1;
    }
    takeRecords() {
      return [];
    }
  }

  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  try {
    render(BagForm, {
      props: {
        initial: NEW_BAG,
        lists,
        today: "2026-12-16",
        adding: true,
        rest: true,
        pricing: { orders: [], subscriptions: [], sellers: ["Sey"] },
        submitLabel: "Add bag",
        submit: vi.fn(async () => null),
      },
    });
    expect(constructorCalls).toBe(1);
    expect(disconnectCalls).toBe(0);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Name"), "Kamwangi AA");
    const weight = screen.getByLabelText("Weight (g)");
    await user.clear(weight);
    await user.type(weight, "250");
    await user.selectOptions(screen.getByLabelText("Order"), "new");
    await user.type(screen.getByRole("combobox", { name: "Seller" }), "Sey");
    await user.type(screen.getByLabelText("Total charged ($)"), "42.50");

    expect(constructorCalls).toBe(1);
    expect(disconnectCalls).toBe(0);

    cleanup();
    expect(disconnectCalls).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("debounces sessionStorage draft writes across keystrokes and flushes on pagehide and unmount", async () => {
  await withFakeTimers(async () => {
    const key = "offroast:test-debounced-draft";
    const cancelKey = "offroast:test-cancelled-draft";
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(cancelKey);
    const setItemSpy = vi.spyOn(sessionStorage, "setItem");

    try {
      render(BagForm, {
        props: {
          initial: NEW_BAG,
          lists,
          today: "2026-12-16",
          adding: true,
          draftKey: key,
          submitLabel: "Add bag",
          submit: vi.fn(async () => null),
        },
      });

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const nameInput = screen.getByLabelText("Name");
      await user.type(nameInput, "Kamwangi");

      // Not written synchronously on every keystroke.
      const draftWrites = () => setItemSpy.mock.calls.filter(([k]) => k === key);
      expect(draftWrites()).toHaveLength(0);
      expect(sessionStorage.getItem(key)).toBeNull();

      // Written once after the 300ms debounce window.
      await vi.advanceTimersByTimeAsync(300);
      expect(sessionStorage.getItem(key)).toContain("Kamwangi");
      expect(draftWrites()).toHaveLength(1);

      // Flushes immediately on pagehide without waiting for the debounce window.
      setItemSpy.mockClear();
      await user.type(nameInput, " AA");
      expect(draftWrites()).toHaveLength(0);
      window.dispatchEvent(new Event("pagehide"));
      expect(draftWrites()).toHaveLength(1);
      expect(sessionStorage.getItem(key)).toContain("Kamwangi AA");

      // Flushes immediately on unmount without losing recent edits.
      setItemSpy.mockClear();
      await user.type(nameInput, " Lot 1");
      expect(draftWrites()).toHaveLength(0);
      cleanup();
      expect(draftWrites()).toHaveLength(1);
      expect(sessionStorage.getItem(key)).toContain("Kamwangi AA Lot 1");

      // Cancelling/discarding cancels any queued draft write and does not rewrite on unmount.
      const navigateMock = vi.fn().mockResolvedValue(undefined);
      installNavigation(navigateMock);
      setItemSpy.mockClear();
      render(BagForm, {
        props: {
          initial: NEW_BAG,
          lists,
          today: "2026-12-16",
          adding: true,
          draftKey: cancelKey,
          submitLabel: "Add bag",
          submit: vi.fn(async () => null),
          cancelHref: "/",
        },
      });
      await user.type(screen.getByLabelText("Name"), "Discard Me");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(navigateMock).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenCalledWith("/", undefined);
      cleanup();
      await vi.advanceTimersByTimeAsync(350);
      expect(sessionStorage.getItem(cancelKey)).toBeNull();
    } finally {
      installNavigation(async () => {});
      setItemSpy.mockRestore();
      sessionStorage.removeItem(key);
      sessionStorage.removeItem(cancelKey);
    }
  });
});

it("tracks dirty state across scalar, array, freeze-on-arrival, and pricing edits", async () => {
  render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      agtron: true,
      rest: true,
      pricing: {
        orders: [{ id: 7, label: "Sey", summary: "$40, 1 bag", open: true }],
        subscriptions: [],
        sellers: ["Sey"],
      },
      submitLabel: "Add bag",
      submit: vi.fn(async () => null),
    },
  });

  expect(hasUnsavedChanges()).toBe(false);
  const user = userEvent.setup();

  // Scalar field edit and revert.
  const nameInput = screen.getByLabelText("Name");
  await user.type(nameInput, "Gesha");
  expect(hasUnsavedChanges()).toBe(true);
  await user.clear(nameInput);
  expect(hasUnsavedChanges()).toBe(false);

  // String-array field edit and revert.
  const notesInput = screen.getByRole("combobox", { name: "Tasting notes" });
  await user.type(notesInput, "Blackcurrant{Enter}");
  expect(hasUnsavedChanges()).toBe(true);
  await user.click(screen.getByRole("button", { name: "Remove Blackcurrant" }));
  expect(hasUnsavedChanges()).toBe(false);

  // Freeze on arrival toggle and revert.
  const freezeCheckbox = screen.getByLabelText("Freeze on arrival");
  await user.click(freezeCheckbox);
  expect(hasUnsavedChanges()).toBe(true);
  await user.click(freezeCheckbox);
  expect(hasUnsavedChanges()).toBe(false);

  // Pricing edits: existing order, item price, new order, and revert.
  const orderSelect = screen.getByLabelText("Order");
  await user.selectOptions(orderSelect, "order:7");
  expect(hasUnsavedChanges()).toBe(true);
  await user.selectOptions(orderSelect, "none");
  expect(hasUnsavedChanges()).toBe(false);

  await user.selectOptions(orderSelect, "new");
  expect(hasUnsavedChanges()).toBe(true);
  await user.selectOptions(orderSelect, "none");
  expect(hasUnsavedChanges()).toBe(false);
});

it("docks [data-form-actions] to bottom: 0 with safe-area padding when dockBottom is enabled, and above TabBar otherwise", () => {
  const { container: docked } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      dockBottom: true,
      submitLabel: "Add bag",
      submit: vi.fn(async () => null),
    },
  });
  const dockedBar = docked.querySelector("[data-form-actions]")!;
  expect(dockedBar.className).toContain("max-md:bottom-0");
  expect(dockedBar.className).toContain("max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]");
  expect(dockedBar.className).not.toContain("max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))]");

  cleanup();
  const { container: aboveTabBar } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      submitLabel: "Save changes",
      submit: vi.fn(async () => null),
    },
  });
  const editBar = aboveTabBar.querySelector("[data-form-actions]")!;
  expect(editBar.className).toContain("max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))]");
  expect(editBar.className).not.toContain("max-md:bottom-0");
});

it("uses the active account currency for BagForm price labels and symbol parsing", async () => {
  const user = userEvent.setup();
  const submit = vi.fn(async () => null);
  const pricing = {
    orders: [],
    subscriptions: [],
    sellers: ["La Cabra"],
    selected: "none",
    itemCents: null,
  };

  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Huila Pink Bourbon", roast_date: "2026-12-01" },
      lists,
      today: "2026-12-10",
      pricing,
      currency: "EUR",
      submitLabel: "Add bag",
      submit,
    },
  });

  await user.selectOptions(screen.getByLabelText("Order"), "new");
  await user.type(screen.getByRole("combobox", { name: "Seller" }), "La Cabra{Enter}");
  const totalInput = screen.getByLabelText("Total charged (€)");
  await user.type(totalInput, "€18.50");
  await user.click(screen.getByRole("button", { name: "Add bag" }));

  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      order: expect.objectContaining({ kind: "new", total_cents: 1850 }),
    }),
  );

  cleanup();
  submit.mockReset();
  submit.mockResolvedValue(null);

  render(BagForm, {
    props: {
      initial: { ...NEW_BAG, name: "Glitch Geisha", roast_date: "2026-12-01" },
      lists,
      today: "2026-12-10",
      pricing,
      currency: "JPY",
      submitLabel: "Add bag",
      submit,
    },
  });

  await user.selectOptions(screen.getByLabelText("Order"), "new");
  await user.type(screen.getByRole("combobox", { name: "Seller" }), "Glitch{Enter}");
  const jpTotal = screen.getByLabelText("Total charged (¥)") as HTMLInputElement;
  expect(jpTotal.placeholder).toBe("0");
  expect(jpTotal.getAttribute("inputmode")).toBe("numeric");

  // Rejects decimals in zero-decimal currencies and enforces MAX_MONEY_UNITS before submit.
  await user.type(jpTotal, "2800.5");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(
    screen
      .getAllByRole("alert")
      .map((el) => el.textContent)
      .filter(Boolean),
  ).toEqual(["Total needs to be a whole amount like 2800, with no minus sign."]);
  expect(submit).not.toHaveBeenCalled();

  await user.clear(jpTotal);
  await user.type(jpTotal, "10000001");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(
    screen
      .getAllByRole("alert")
      .map((el) => el.textContent)
      .filter(Boolean),
  ).toEqual(["Total can be at most ¥10,000,000."]);
  expect(submit).not.toHaveBeenCalled();

  await user.clear(jpTotal);
  await user.type(jpTotal, "¥2,800");
  await user.click(screen.getByRole("button", { name: "Add bag" }));

  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      order: expect.objectContaining({ kind: "new", total_cents: 2800 }),
    }),
  );
});

it("auto-scrolls the active section pill into view on overflowing viewports and clamps to bounds", async () => {
  let observerCallback: IntersectionObserverCallback | undefined;
  class MockIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) {
      observerCallback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  const origScrollHeight = Object.getOwnPropertyDescriptor(document.documentElement, "scrollHeight");
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 2000, configurable: true });
  try {
    const { container } = render(BagForm, {
      props: {
        initial: NEW_BAG,
        lists,
        today: "2026-12-16",
        adding: true,
        rest: true,
        pricing: { orders: [], subscriptions: [], sellers: ["Sey"] },
        submitLabel: "Add bag",
        submit: vi.fn(async () => null),
      },
    });

    const navList = container.querySelector<HTMLDivElement>("[data-form-section-nav] > div")!;
    Object.defineProperty(navList, "clientWidth", { value: 350, configurable: true });
    Object.defineProperty(navList, "scrollWidth", { value: 520, configurable: true });
    let currentScrollLeft = 0;
    Object.defineProperty(navList, "scrollLeft", {
      get: () => currentScrollLeft,
      set: (v: number) => {
        currentScrollLeft = v;
      },
      configurable: true,
    });
    vi.spyOn(navList, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 0, 350, 44));
    const scrollToSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === "object" && options && typeof options.left === "number") {
        currentScrollLeft = options.left;
      }
    });
    navList.scrollTo = scrollToSpy as unknown as typeof navList.scrollTo;

    const nav = within(container.querySelector("[data-form-section-nav]")!);
    const coffeeBtn = nav.getByRole("button", { name: /Coffee/ });
    const roastBtn = nav.getByRole("button", { name: /Roast & rest/ });
    const orderBtn = nav.getByRole("button", { name: /Order & price/ });

    vi.spyOn(coffeeBtn, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(20 - currentScrollLeft, 0, 70, 36),
    );
    vi.spyOn(roastBtn, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(220 - currentScrollLeft, 0, 100, 36),
    );
    vi.spyOn(orderBtn, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(370 - currentScrollLeft, 0, 110, 36),
    );

    // Scroll-spy updates activeSection to "roast": centers pill at 200 - (350 - 100)/2 = 75.
    const roastSection = container.querySelector<HTMLElement>('[data-form-section="roast"]')!;
    observerCallback?.(
      [{ target: roastSection, isIntersecting: true, intersectionRatio: 0.9 } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await vi.waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 75, behavior: "smooth" });
    });

    // Clicking "Order & price": raw target is 350 - (350 - 110)/2 = 230, clamped to maxScroll (170).
    scrollToSpy.mockClear();
    const user = userEvent.setup();
    await user.click(orderBtn);
    await vi.waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 170, behavior: "smooth" });
    });

    // Clicking back to "Coffee": clamps to 0.
    scrollToSpy.mockClear();
    await user.click(coffeeBtn);
    await vi.waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 0, behavior: "smooth" });
    });
  } finally {
    if (origScrollHeight) {
      Object.defineProperty(document.documentElement, "scrollHeight", origScrollHeight);
    } else {
      delete (document.documentElement as unknown as Record<string, unknown>).scrollHeight;
    }
    vi.unstubAllGlobals();
  }
});

it("skips horizontal nav scrolling when there is no overflow and respects prefers-reduced-motion", async () => {
  const { container } = render(BagForm, {
    props: {
      initial: NEW_BAG,
      lists,
      today: "2026-12-16",
      adding: true,
      rest: true,
      pricing: { orders: [], subscriptions: [], sellers: ["Sey"] },
      submitLabel: "Add bag",
      submit: vi.fn(async () => null),
    },
  });

  const navList = container.querySelector<HTMLDivElement>("[data-form-section-nav] > div")!;
  let scrollWidth = 350;
  Object.defineProperty(navList, "clientWidth", { value: 350, configurable: true });
  Object.defineProperty(navList, "scrollWidth", { get: () => scrollWidth, configurable: true });
  vi.spyOn(navList, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 350, 44));
  const scrollToSpy = vi.fn();
  navList.scrollTo = scrollToSpy as unknown as typeof navList.scrollTo;

  const nav = within(container.querySelector("[data-form-section-nav]")!);
  const roastBtn = nav.getByRole("button", { name: /Roast & rest/ });
  const orderBtn = nav.getByRole("button", { name: /Order & price/ });
  vi.spyOn(roastBtn, "getBoundingClientRect").mockReturnValue(new DOMRect(220, 0, 100, 36));
  vi.spyOn(orderBtn, "getBoundingClientRect").mockReturnValue(new DOMRect(350, 0, 110, 36));

  // No overflow (desktop layout): scrollTo is never called.
  const user = userEvent.setup();
  await user.click(roastBtn);
  expect(scrollToSpy).not.toHaveBeenCalled();

  // Enable overflow and reduced motion: uses behavior: "auto".
  scrollWidth = 520;
  const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
  try {
    await user.click(orderBtn);
    await vi.waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 170, behavior: "auto" });
    });
  } finally {
    matchMediaSpy.mockRestore();
  }
});

it("guards unsaved changes for extraDirty without writing an empty sessionStorage draft", async () => {
  await withFakeTimers(async () => {
    const key = "offroast:test-extra-only-draft";
    sessionStorage.removeItem(key);
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);

    try {
      const { rerender } = render(BagForm, {
        props: {
          initial: NEW_BAG,
          lists,
          today: "2026-12-16",
          adding: true,
          draftKey: key,
          extraDirty: true,
          submitLabel: "Add bag",
          submit: vi.fn(async () => null),
          cancelHref: "/",
        },
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

      expect(hasUnsavedChanges()).toBe(true);
      const unloadEvent = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unloadEvent);
      expect(unloadEvent.defaultPrevented).toBe(true);

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();
      expect(navigateMock).not.toHaveBeenCalled();

      // Photo-only state must not persist an empty draft to sessionStorage.
      await vi.advanceTimersByTimeAsync(350);
      window.dispatchEvent(new Event("pagehide"));
      expect(sessionStorage.getItem(key)).toBeNull();

      // Clearing extraDirty makes the form clean and dismisses the discard prompt.
      await rerender({ extraDirty: false });
      expect(hasUnsavedChanges()).toBe(false);
      expect(screen.queryByText("Discard unsaved changes?")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(navigateMock).toHaveBeenCalledWith("/", undefined);
    } finally {
      installNavigation(async () => {});
      sessionStorage.removeItem(key);
    }
  });
});

it("persists hadExtra in drafts, appends extraRestoreNote until extraDirty returns, and calls onClearDraft", async () => {
  await withFakeTimers(async () => {
    const key = "offroast:test-extra-restore-draft";
    sessionStorage.removeItem(key);

    try {
      const { rerender } = render(BagForm, {
        props: {
          initial: NEW_BAG,
          lists,
          today: "2026-12-16",
          adding: true,
          draftKey: key,
          extraDirty: false,
          extraRestoreNote: "Select your photo again.",
          submitLabel: "Add bag",
          submit: vi.fn(async () => null),
        },
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

      await user.type(screen.getByLabelText("Name"), "Gesha Village");
      await vi.advanceTimersByTimeAsync(350);
      expect(JSON.parse(sessionStorage.getItem(key)!).hadExtra).toBeUndefined();

      // Toggling extraDirty on updates the draft with hadExtra: true.
      await rerender({ extraDirty: true });
      await vi.advanceTimersByTimeAsync(350);
      expect(JSON.parse(sessionStorage.getItem(key)!).hadExtra).toBe(true);

      // Toggling extraDirty off before reload clears hadExtra from the draft.
      await rerender({ extraDirty: false });
      await vi.advanceTimersByTimeAsync(350);
      expect(JSON.parse(sessionStorage.getItem(key)!).hadExtra).toBeUndefined();

      // Re-enable extraDirty and flush on unmount to simulate reload with a staged photo.
      await rerender({ extraDirty: true });
      cleanup();
      expect(JSON.parse(sessionStorage.getItem(key)!).hadExtra).toBe(true);

      // Remount with extraDirty: false -> banner and LiveStatus include extraRestoreNote.
      const onClearDraft = vi.fn();
      const restored = render(BagForm, {
        props: {
          initial: NEW_BAG,
          lists,
          today: "2026-12-16",
          adding: true,
          draftKey: key,
          extraDirty: false,
          onClearDraft,
          extraRestoreNote: "Select your photo again.",
          submitLabel: "Add bag",
          submit: vi.fn(async () => null),
        },
      });
      const liveStatus = restored.container.querySelector(
        'span[role="status"][aria-live="polite"][aria-atomic="true"]',
      ) as HTMLElement;
      const clearDraftBtn = screen.getByRole("button", { name: "Clear draft" });
      expect(liveStatus.textContent).toBe("Unfinished bag restored. Select your photo again.");
      expect(clearDraftBtn.parentElement?.textContent).toContain("Unfinished bag restored. Select your photo again.");

      // Selecting a new photo (extraDirty: true) clears the stale restore note.
      await restored.rerender({ extraDirty: true });
      expect(liveStatus.textContent).toBe("Unfinished bag restored.");
      expect(clearDraftBtn.parentElement?.textContent).toContain("Unfinished bag restored.");
      expect(clearDraftBtn.parentElement?.textContent).not.toContain("Select your photo again.");

      // Confirming Clear draft invokes onClearDraft and resets the draft.
      await user.click(screen.getByRole("button", { name: "Clear draft" }));
      await user.click(screen.getByRole("button", { name: "Yes, clear" }));
      expect(onClearDraft).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(key)).toBeNull();
      expect(liveStatus.textContent).toBe("Draft cleared.");
    } finally {
      sessionStorage.removeItem(key);
    }
  });
});
