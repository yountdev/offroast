import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import RestWindowSettings from "../../src/components/rest/RestWindowSettings.svelte";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import SettingsForm from "../../src/components/SettingsForm.svelte";
import SettingToggles from "../../src/components/SettingToggles.svelte";
import TagManager from "../../src/components/TagManager.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import type { OrderView } from "../../src/lib/db/pricing";
import { buildRewind } from "../../src/lib/rewind";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";
import { actions } from "../helpers/astro-actions";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  delete actions.settings;
  delete actions.account;
});

describe("SettingToggles independent save feedback", () => {
  it("sends independent requests for sibling switches and shows a 2-second inline checkmark per switch", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<{ error?: { message: string } }>();
    const second = Promise.withResolvers<{ error?: { message: string } }>();
    const update = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    actions.settings = { update };

    render(SettingToggles, {
      items: [
        { key: "show_roast_level", title: "Show roast level", hint: "Shows UL to D.", on: false },
        { key: "agtron_enabled", title: "Agtron", hint: "Adds an Agtron field.", on: false },
      ],
    });

    const roastSwitch = screen.getByRole<HTMLButtonElement>("switch", { name: "Show roast level" });
    const agtronSwitch = screen.getByRole<HTMLButtonElement>("switch", { name: "Agtron" });
    const roastControl = roastSwitch.closest(".settings-row-control")!;
    const agtronControl = agtronSwitch.closest(".settings-row-control")!;
    const roastStatus = roastControl.querySelector('[role="status"]')!;
    const agtronStatus = agtronControl.querySelector('[role="status"]')!;
    const roastCheck = roastControl.querySelector('[aria-hidden="true"]')!;
    const agtronCheck = agtronControl.querySelector('[aria-hidden="true"]')!;

    await fireEvent.click(roastSwitch);
    expect(roastSwitch.disabled).toBe(false);
    expect(roastSwitch.getAttribute("aria-disabled")).toBe("true");
    expect(agtronSwitch.getAttribute("aria-disabled")).toBeNull();
    expect(roastStatus.textContent).toBe("Saving…");

    // Sibling switch stays interactive and fires its own request concurrently.
    await fireEvent.click(agtronSwitch);
    expect(agtronSwitch.disabled).toBe(false);
    expect(agtronSwitch.getAttribute("aria-disabled")).toBe("true");
    expect(agtronStatus.textContent).toBe("Saving…");
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenNthCalledWith(1, { show_roast_level: true });
    expect(update).toHaveBeenNthCalledWith(2, { agtron_enabled: true });

    first.resolve({});
    await waitFor(() => {
      expect(roastStatus.textContent).toBe("Saved");
    });
    expect(roastSwitch.getAttribute("aria-disabled")).toBeNull();
    expect(roastSwitch.getAttribute("aria-checked")).toBe("true");
    expect(roastCheck.classList.contains("opacity-100")).toBe(true);
    expect(agtronCheck.classList.contains("opacity-0")).toBe(true);

    second.resolve({});
    await waitFor(() => {
      expect(agtronStatus.textContent).toBe("Saved");
    });
    expect(agtronSwitch.getAttribute("aria-disabled")).toBeNull();
    expect(agtronSwitch.getAttribute("aria-checked")).toBe("true");
    expect(agtronCheck.classList.contains("opacity-100")).toBe(true);

    await vi.advanceTimersByTimeAsync(2000);
    expect(roastStatus.textContent).toBe("");
    expect(agtronStatus.textContent).toBe("");
    expect(roastCheck.classList.contains("opacity-0")).toBe(true);
    expect(agtronCheck.classList.contains("opacity-0")).toBe(true);
  });
});

describe("Uniform control heights and DESIGN.md tokens", () => {
  it("uses default btn height and text-micro in RestWindowSettings action bar", () => {
    const { container } = render(RestWindowSettings, {
      initial: { ...DEFAULT_REST_CONFIG, enabled: true },
      defaults: DEFAULT_REST_CONFIG,
    });
    const reset = screen.getByRole("button", { name: "Reset to defaults" });
    expect(reset.classList.contains("btn")).toBe(true);
    expect(reset.classList.contains("btn-quiet")).toBe(true);
    expect(reset.classList.contains("btn-small")).toBe(false);

    const status = container.querySelector('#rest-levels [role="status"]')!;
    expect(status.classList.contains("text-micro")).toBe(true);
    expect(status.classList.contains("text-xs")).toBe(false);
  });

  it("uses default btn height for OrderPage delete controls", async () => {
    const order: OrderView = {
      id: 10,
      title: "Sey, Nov 2026",
      seller: "Sey",
      box: false,
      ordered_on: "2026-11-10",
      total_cents: 6400,
      items_cents: 5800,
      shipping_cents: 600,
      tax_cents: 0,
      discount_cents: 0,
      note: null,
      expected: 2,
      missing: 0,
      missing_cents: 0,
      split: "weight",
      bags: [],
      lines: [{ label: "Items", cents: 5800 }],
    };
    render(OrderPage, { props: { order, sellers: ["Sey"], today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Edit order" }));

    const deleteOrder = screen.getByRole("button", { name: "Delete order" });
    expect(deleteOrder.classList.contains("btn")).toBe(true);
    expect(deleteOrder.classList.contains("btn-small")).toBe(false);

    await fireEvent.click(deleteOrder);
    const confirmDelete = screen.getByRole("button", { name: "Delete" });
    const keep = screen.getByRole("button", { name: "Keep" });
    expect(confirmDelete.classList.contains("btn-small")).toBe(false);
    expect(keep.classList.contains("btn-small")).toBe(false);
  });

  it("uses default btn height for PricesSettings subscription form buttons and default field height for currency select", async () => {
    render(PricesSettings, {
      props: { subscriptions: [], orders: [], sellers: ["Shoebox"], tracking: true },
    });
    const currencySelect = screen.getByLabelText("Currency");
    expect(currencySelect.classList.contains("field")).toBe(true);
    expect(currencySelect.classList.contains("field-small")).toBe(false);

    await fireEvent.click(screen.getByRole("button", { name: "Add subscription" }));

    const submit = screen.getByRole("button", { name: "Add subscription" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(submit.classList.contains("btn")).toBe(true);
    expect(submit.classList.contains("btn-small")).toBe(false);
    expect(cancel.classList.contains("btn")).toBe(true);
    expect(cancel.classList.contains("btn-small")).toBe(false);
  });

  it("uses default bordered .view-switch and rounded-md keepsake mat in RewindDeck", async () => {
    const bag: Bag = {
      id: 1,
      name: "Benti Nenka",
      state: "empty",
      caffeine: "regular",
      decaf_method: null,
      low_caf_reason: null,
      product_url: null,
      image_key: null,
      region: null,
      producer: null,
      farm: null,
      roaster: { id: 1, name: "Sey" },
      origin: { id: 1, name: "Ethiopia" },
      amount_g: 250,
      roast_date: "2026-01-12",
      processing: [{ id: 10, name: "Washed", family: null }],
      varietals: [{ id: 20, name: "Heirloom", family: null }],
      tasting_notes: [{ id: 30, name: "Jasmine", family: "pink" }],
      freezes: [],
      days_frozen: 0,
      days_rested: null,
      opened_on: null,
      emptied_on: null,
      rest_at_open: null,
      days_open: null,
      order_id: null,
      item_cents: null,
      created_at: "2026-01-14 09:00:00",
      updated_at: "2026-01-14 09:00:00",
      roast_level: null,
      agtron: null,
      rest_days: null,
      roaster_rest_days: null,
      rest: null,
    };
    const report = buildRewind([bag], 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    const viewSwitch = screen.getByRole("switch", { name: "All cards" });
    expect(viewSwitch.className).toBe("view-switch");

    await fireEvent.click(viewSwitch);
    const mat = container.querySelector(".rewind-receipt-mat")!;
    expect(mat.classList.contains("rounded-md")).toBe(true);
    expect(mat.classList.contains("rounded-lg")).toBe(false);
  });

  it("gives the TagManager Show bags link a 44px coarse-pointer hit area via hit-inline", async () => {
    const options = {
      roasters: [{ id: 1, name: "Sey", bags: 2, rest_min_days: null }],
      origins: [],
      tags: [],
    } as unknown as Options;

    render(TagManager, { props: { options, list: "roasters" } });
    await fireEvent.click(screen.getByRole("button", { name: /^Sey/ }));

    const showBagsLink = screen.getByRole("link", { name: "Show 2 bags" });
    expect(showBagsLink.classList.contains("hit-inline")).toBe(true);
    expect(showBagsLink.classList.contains("inline-flex")).toBe(true);
    expect(showBagsLink.classList.contains("items-center")).toBe(true);
  });

  it("flattens the tasting notes toolbar with full-width mobile search and sibling controls", () => {
    const options = {
      roasters: [],
      origins: [],
      tags: [
        { id: 1, kind: "tasting_note", name: "Jasmine", family: "pink", bags: 2 },
        { id: 2, kind: "tasting_note", name: "Bergamot", family: "orange", bags: 1 },
      ],
    } as unknown as Options;

    render(TagManager, { props: { options, list: "tasting_note" } });

    const searchField = screen.getByRole("searchbox", { name: "Search tasting notes" }).parentElement!;
    const groupSwitch = screen.getByRole("switch", { name: "Group by family" });
    const countLabel = screen.getByText("2 tasting notes");
    const toolbar = searchField.parentElement!;

    expect(groupSwitch.parentElement).toBe(toolbar);
    expect(countLabel.parentElement).toBe(toolbar);
    expect(searchField.classList.contains("max-sm:basis-full")).toBe(true);
    expect(searchField.classList.contains("max-sm:max-w-none")).toBe(true);
    expect(countLabel.classList.contains("sm:ml-auto")).toBe(true);
  });

  it("keeps non-tasting-note toolbars without the full-width mobile search override", () => {
    const options = {
      roasters: [{ id: 1, name: "Sey", bags: 2, rest_min_days: null }],
      origins: [],
      tags: [],
    } as unknown as Options;

    render(TagManager, { props: { options, list: "roasters" } });

    const searchField = screen.getByRole("searchbox", { name: "Search roasters" }).parentElement!;
    const countLabel = screen.getByText("1 roaster");
    const toolbar = searchField.parentElement!;

    expect(countLabel.parentElement).toBe(toolbar);
    expect(searchField.classList.contains("max-sm:basis-full")).toBe(false);
    expect(searchField.classList.contains("max-sm:max-w-none")).toBe(false);
    expect(countLabel.classList.contains("sm:ml-auto")).toBe(true);
  });
});

describe("Settings row grid vs stacked layout classes", () => {
  it("uses non-wrapping .settings-row for switches and numeric fields and renders inline errors as direct children", async () => {
    const { container: togglesContainer } = render(SettingToggles, {
      items: [{ key: "coffee_name_enabled", title: "Coffee name", hint: "Adds a Name field.", on: true }],
    });
    const toggleRow = togglesContainer.querySelector(".settings-row")!;
    expect(toggleRow.classList.contains("settings-row-wrap")).toBe(false);
    const toggleBtn = screen.getByRole<HTMLButtonElement>("switch", { name: "Coffee name" });
    expect(toggleBtn.classList.contains("h-11")).toBe(true);
    expect(toggleBtn.classList.contains("w-11")).toBe(true);

    actions.settings = { update: vi.fn().mockResolvedValue({ error: { message: "Couldn’t save." } }) };
    await fireEvent.click(toggleBtn);
    const toggleError = await screen.findByText("Couldn’t save.", {
      selector: '#coffee_name_enabled-error[role="alert"]',
    });
    expect(toggleError.parentElement).toBe(toggleRow);
    expect(toggleError.classList.contains("note-error")).toBe(true);

    const { container: formContainer } = render(SettingsForm, {
      initial: { weekly_grams: 200, other_threshold: 1 },
    });
    const formRows = [...formContainer.querySelectorAll(".settings-row")];
    expect(formRows).toHaveLength(2);
    for (const row of formRows) {
      expect(row.classList.contains("settings-row-wrap")).toBe(false);
    }

    const gramsInput = screen.getByLabelText(/Grams per week/) as unknown as HTMLInputElement;
    await fireEvent.input(gramsInput, { target: { value: "0" } });
    await fireEvent.change(gramsInput);
    const gramsError = await screen.findByText("Enter a whole number from 1 to 10,000.", {
      selector: '#weekly_grams-error[role="alert"]',
    });
    expect(gramsError.parentElement).toBe(formRows[0]);
    expect(gramsError.classList.contains("note-error")).toBe(true);

    const { container: restContainer } = render(RestWindowSettings, {
      initial: { ...DEFAULT_REST_CONFIG, enabled: true },
      defaults: DEFAULT_REST_CONFIG,
    });
    const decafRow = restContainer.querySelector("label[for='decaf-start']")!.closest(".settings-row")!;
    expect(decafRow.classList.contains("settings-row-wrap")).toBe(false);
  });

  it("keeps .settings-row-wrap on wide-control rows like PricesSettings subscriptions", () => {
    render(PricesSettings, {
      props: {
        subscriptions: [
          {
            id: 1,
            seller: "SEY",
            name: null,
            bags_per_box: 2,
            price_cents: 4400,
            shipping_cents: 0,
            tax_cents: 0,
            active: true,
            ended: false,
            box_cents: 4400,
            boxes: [],
          },
        ],
        orders: [],
        sellers: ["SEY"],
        tracking: true,
      },
    });
    const subRow = screen.getByText("SEY", { selector: ".settings-row-title" }).closest("li")!;
    expect(subRow.classList.contains("settings-row-wrap")).toBe(true);
  });
});

describe("SettingsForm numeric bounds validation", () => {
  it("renders min and max attributes and blocks out-of-range values with inline range errors", async () => {
    const update = vi.fn().mockResolvedValue({});
    actions.settings = { update };

    render(SettingsForm, {
      initial: { weekly_grams: 200, other_threshold: 2 },
    });

    const gramsInput = screen.getByLabelText(/Grams per week/) as unknown as HTMLInputElement;
    const cutoffInput = screen.getByLabelText(/Roasters chart cutoff/) as unknown as HTMLInputElement;

    expect(gramsInput.getAttribute("min")).toBe("1");
    expect(gramsInput.getAttribute("max")).toBe("10000");
    expect(cutoffInput.getAttribute("min")).toBe("0");
    expect(cutoffInput.getAttribute("max")).toBe("100");

    for (const badGrams of ["0", "10001"]) {
      await fireEvent.input(gramsInput, { target: { value: badGrams } });
      await fireEvent.change(gramsInput);
      const gramsError = await screen.findByText("Enter a whole number from 1 to 10,000.", {
        selector: '#weekly_grams-error[role="alert"]',
      });
      expect(gramsError).toBeTruthy();
      expect(gramsInput.getAttribute("aria-invalid")).toBe("true");
      expect(gramsInput.getAttribute("aria-describedby")).toBe("weekly_grams-error");
    }

    for (const badCutoff of ["-1", "101"]) {
      await fireEvent.input(cutoffInput, { target: { value: badCutoff } });
      await fireEvent.change(cutoffInput);
      const cutoffError = await screen.findByText("Enter a whole number from 0 to 100.", {
        selector: '#other_threshold-error[role="alert"]',
      });
      expect(cutoffError).toBeTruthy();
      expect(cutoffInput.getAttribute("aria-invalid")).toBe("true");
      expect(cutoffInput.getAttribute("aria-describedby")).toBe("other_threshold-error");
    }

    expect(update).not.toHaveBeenCalled();
  });

  it("saves valid boundary values for weekly_grams and other_threshold", async () => {
    const update = vi.fn().mockResolvedValue({});
    actions.settings = { update };

    render(SettingsForm, {
      initial: { weekly_grams: 200, other_threshold: 2 },
    });

    const gramsInput = screen.getByLabelText(/Grams per week/) as unknown as HTMLInputElement;
    const cutoffInput = screen.getByLabelText(/Roasters chart cutoff/) as unknown as HTMLInputElement;

    for (const val of [1, 10000]) {
      await fireEvent.input(gramsInput, { target: { value: String(val) } });
      await fireEvent.change(gramsInput);
      await waitFor(() => {
        expect(update).toHaveBeenCalledWith({ weekly_grams: val });
      });
      expect(gramsInput.getAttribute("aria-invalid")).toBe("false");
    }

    for (const val of [0, 100]) {
      await fireEvent.input(cutoffInput, { target: { value: String(val) } });
      await fireEvent.change(cutoffInput);
      await waitFor(() => {
        expect(update).toHaveBeenCalledWith({ other_threshold: val });
      });
      expect(cutoffInput.getAttribute("aria-invalid")).toBe("false");
    }

    expect(update).toHaveBeenCalledTimes(4);
  });
});
