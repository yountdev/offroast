import { cleanup, render, screen } from "@testing-library/svelte";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../../src/lib/auth/users";
import * as bagsDb from "../../src/lib/db/bags";
import { createBag, updateBagForAction } from "../../src/lib/db/bags";
import { bagCreate } from "../../src/shared/schemas";
import { loadHistory } from "../../src/views/History";
import History from "../../src/views/History.svelte";
import { localD1 } from "../helpers/d1";

const TODAY = "2026-12-25";

const makeBag = (input: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse(input);
  return bag;
};

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const optionLabels = (label: string) => {
  const select = screen.getByLabelText(label);
  return [...select.querySelectorAll("option")].map((o) => o.textContent?.trim() ?? "");
};

describe("History dropdown options and single-pass roast-date sort", () => {
  it("renders derived dropdown options with spelling merges, omits zero-bag items, and preserves unknown URL selections", async () => {
    await createBag(
      d1.db,
      OWNER_ID,
      makeBag({
        name: "Alpha",
        roaster: "Sey",
        origin: "Colombia",
        region: "huila",
        producer: "el paraiso",
        processing: ["Washed"],
        varietals: ["Pink Bourbon"],
        tasting_notes: ["Peach"],
        roast_date: "2026-12-10",
      }),
      TODAY,
    );
    await createBag(
      d1.db,
      OWNER_ID,
      makeBag({
        name: "Beta",
        roaster: "April",
        origin: "Ethiopia",
        region: "Huila",
        producer: "El Paraiso",
        processing: ["Natural"],
        varietals: ["Heirloom"],
        tasting_notes: ["Jasmine"],
        roast_date: "2026-12-20",
      }),
      TODAY,
    );
    const detached = await createBag(
      d1.db,
      OWNER_ID,
      makeBag({
        name: "Detached",
        roaster: "Unused Roaster",
        origin: "Unused Origin",
        processing: ["Unused Process"],
        varietals: ["Unused Variety"],
        tasting_notes: ["Unused Note"],
        roast_date: "2026-12-15",
      }),
      TODAY,
    );
    await updateBagForAction(
      d1.db,
      OWNER_ID,
      { id: detached.id, roaster: null, origin: null, processing: [], varietals: [], tasting_notes: [] },
      TODAY,
    );

    const search = "?region=UnknownRegion&producer=UnknownProducer";
    const data = await loadHistory(d1.db, OWNER_ID, TODAY, search);
    render(History, { data, search });

    expect(optionLabels("Roaster")).toEqual(["Roaster", "April", "Sey"]);
    expect(optionLabels("Origin")).toEqual(["Origin", "Colombia", "Ethiopia"]);
    // Tie between "Huila" and "huila" favors capital "Huila", plus active unknown URL value.
    expect(optionLabels("Region")).toEqual(["Region", "Huila", "UnknownRegion"]);
    expect(optionLabels("Producer")).toEqual(["Producer", "El Paraiso", "UnknownProducer"]);
    expect(optionLabels("Process")).toEqual(["Process", "Natural", "Washed"]);
    expect(optionLabels("Variety")).toEqual(["Variety", "Heirloom", "Pink Bourbon"]);
    expect(optionLabels("Tasting note")).toEqual(["Tasting note", "Jasmine", "Peach"]);

    const regionSelected = [...screen.getByLabelText("Region").querySelectorAll("option")].find((o) =>
      o.hasAttribute("selected"),
    );
    const producerSelected = [...screen.getByLabelText("Producer").querySelectorAll("option")].find((o) =>
      o.hasAttribute("selected"),
    );
    expect(regionSelected?.getAttribute("value")).toBe("UnknownRegion");
    expect(producerSelected?.getAttribute("value")).toBe("UnknownProducer");
  });

  it("renders SQL-filtered and SQL-sorted bags without re-sorting in JavaScript", async () => {
    await createBag(d1.db, OWNER_ID, makeBag({ name: "Old Sealed", state: "sealed", roast_date: "2026-12-01" }), TODAY);
    await createBag(d1.db, OWNER_ID, makeBag({ name: "New Sealed", state: "sealed", roast_date: "2026-12-22" }), TODAY);
    await createBag(d1.db, OWNER_ID, makeBag({ name: "Mid Open", state: "open", roast_date: "2026-12-12" }), TODAY);

    const sortSpy = vi.spyOn(bagsDb, "sortByRoastDate");

    const search = "?state=sealed";
    const data = await loadHistory(d1.db, OWNER_ID, TODAY, search);
    expect(sortSpy).not.toHaveBeenCalled();

    render(History, { data, search });

    // Sorting and filtering happen in SQL, so History.svelte never runs sortByRoastDate.
    expect(sortSpy).not.toHaveBeenCalled();

    const rendered = [...document.querySelectorAll("tbody tr a")]
      .map((el) => el.textContent?.trim())
      .filter((t) => t === "New Sealed" || t === "Old Sealed" || t === "Mid Open");
    expect(rendered).toEqual(["New Sealed", "Old Sealed"]);
  });

  it("renders pagination controls preserving active filters and accurate full-dataset totals", async () => {
    for (let i = 1; i <= 5; i++) {
      await createBag(
        d1.db,
        OWNER_ID,
        makeBag({
          name: `Bag ${i}`,
          state: i === 5 ? "empty" : "sealed",
          roaster: "Sey",
          amount_g: 250,
          roast_date: `2026-12-${String(i).padStart(2, "0")}`,
        }),
        TODAY,
      );
    }
    await createBag(
      d1.db,
      OWNER_ID,
      makeBag({ name: "Other Roaster", state: "open", roaster: "April", amount_g: 300, roast_date: "2026-12-20" }),
      TODAY,
    );

    const first = await loadHistory(d1.db, OWNER_ID, TODAY, "", 2);
    const seyId = first.options.roasters.find((r) => r.name === "Sey")!.id;
    const search = `?roaster=${seyId}&page=2`;
    const data = await loadHistory(d1.db, OWNER_ID, TODAY, search, 2);

    render(History, { data, search });

    expect(screen.getByText("5 of 6 bags")).toBeTruthy();
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    const prev = screen.getByRole("link", { name: "Previous" });
    const next = screen.getByRole("link", { name: "Next" });
    expect(prev.getAttribute("href")).toBe(`/all?roaster=${seyId}`);
    expect(next.getAttribute("href")).toBe(`/all?roaster=${seyId}&page=3`);
    // Footer shows full filtered totals across all pages (5 bags, 1.25kg total, 1kg on hand).
    expect(document.querySelector("footer")?.textContent?.trim()).toBe("5 bags / 1.25kg total / 1kg on hand");
  });

  it("renders native disabled buttons instead of aria-disabled spans on first and last pagination pages", async () => {
    for (let i = 1; i <= 5; i++) {
      await createBag(
        d1.db,
        OWNER_ID,
        makeBag({
          name: `Bag ${i}`,
          roast_date: `2026-12-${String(i).padStart(2, "0")}`,
        }),
        TODAY,
      );
    }

    const firstPage = await loadHistory(d1.db, OWNER_ID, TODAY, "", 2);
    render(History, { data: firstPage, search: "" });

    const firstNav = screen.getByRole("navigation", { name: "Pagination" });
    expect(firstNav.querySelectorAll("span[aria-disabled]")).toHaveLength(0);

    const prevButton = screen.getByRole("button", { name: "Previous" });
    expect(prevButton.tagName).toBe("BUTTON");
    expect(prevButton.getAttribute("type")).toBe("button");
    expect(prevButton.hasAttribute("disabled")).toBe(true);
    expect(prevButton.hasAttribute("aria-disabled")).toBe(false);

    const nextLink = screen.getByRole("link", { name: "Next" });
    expect(nextLink.getAttribute("href")).toBe("/all?page=2");
    expect(nextLink.getAttribute("rel")).toBe("next");

    cleanup();

    const lastSearch = "?page=3";
    const lastPage = await loadHistory(d1.db, OWNER_ID, TODAY, lastSearch, 2);
    render(History, { data: lastPage, search: lastSearch });

    const lastNav = screen.getByRole("navigation", { name: "Pagination" });
    expect(lastNav.querySelectorAll("span[aria-disabled]")).toHaveLength(0);

    const prevLink = screen.getByRole("link", { name: "Previous" });
    expect(prevLink.getAttribute("href")).toBe("/all?page=2");
    expect(prevLink.getAttribute("rel")).toBe("prev");

    const nextButton = screen.getByRole("button", { name: "Next" });
    expect(nextButton.tagName).toBe("BUTTON");
    expect(nextButton.getAttribute("type")).toBe("button");
    expect(nextButton.hasAttribute("disabled")).toBe(true);
    expect(nextButton.hasAttribute("aria-disabled")).toBe(false);
  });
});
