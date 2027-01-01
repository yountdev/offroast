import { daysAgoIso, expect, isoTimestampDaysAgo, test } from "./fixtures";

test.describe("History filtering and pagination", () => {
  test("filters bags by search, state, and roaster, and paginates across pages on /all", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    // Seed two roasters and 55 bags (exceeding HISTORY_PAGE_SIZE = 50).
    const roasterA = await worker.db
      .prepare("INSERT INTO roasters (user_id, name) VALUES (1, 'Sey Coffee') RETURNING id")
      .first<{ id: number }>();
    const roasterB = await worker.db
      .prepare("INSERT INTO roasters (user_id, name) VALUES (1, 'Tim Wendelboe') RETURNING id")
      .first<{ id: number }>();
    expect(roasterA?.id).toBeGreaterThan(0);
    expect(roasterB?.id).toBeGreaterThan(0);

    const statements: D1PreparedStatement[] = [];
    for (let i = 1; i <= 55; i++) {
      const padded = String(i).padStart(2, "0");
      const isSpecial = i <= 3;
      const name = isSpecial ? `Washed Gesha Lot ${padded}` : `Archive Roast ${padded}`;
      const state = isSpecial ? "open" : "empty";
      const roasterId = isSpecial ? roasterA!.id : roasterB!.id;
      const roastDate = daysAgoIso(i + 2);
      const updatedAt = isoTimestampDaysAgo(i + 1);
      statements.push(
        worker.db
          .prepare(
            "INSERT INTO bags (user_id, name, state, roaster_id, roast_date, amount_g, updated_at) VALUES (1, ?, ?, ?, ?, 250, ?)",
          )
          .bind(name, state, roasterId, roastDate, updatedAt),
      );
    }
    await worker.db.batch(statements);

    // 1. Load /all and verify pagination shows 55 bags across 2 pages.
    await page.goto("/all");
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    await expect(page.locator("[data-history-count]")).toHaveText("55 bags");

    const pagination = page.getByRole("navigation", { name: "Pagination" });
    await expect(pagination).toBeVisible();
    await expect(pagination.getByText("Page 1 of 2")).toBeVisible();

    // Navigate to Page 2 and confirm the remaining older bags render.
    await pagination.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(/\/all\?page=2$/);
    await expect(page.getByRole("navigation", { name: "Pagination" }).getByText("Page 2 of 2")).toBeVisible();
    await expect(page.getByRole("link", { name: "Archive Roast 55" }).locator("visible=true").first()).toBeVisible();

    // Navigate back to Page 1.
    await page.getByRole("navigation", { name: "Pagination" }).getByRole("link", { name: "Previous" }).click();
    await expect(page).toHaveURL(/\/all$/);
    await expect(page.getByRole("navigation", { name: "Pagination" }).getByText("Page 1 of 2")).toBeVisible();

    // 2. Apply State + Roaster filters (inline on desktop, modal sheet on mobile).
    const mobileFilterTrigger = page.locator('[data-sheet-trigger="history-filters"]');
    if (await mobileFilterTrigger.isVisible()) {
      await mobileFilterTrigger.click();
      const dialog = page.getByRole("dialog", { name: "Filters" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("combobox", { name: "State" }).selectOption("open");
      await dialog.getByRole("combobox", { name: "Roaster" }).selectOption(String(roasterA!.id));
      await dialog.getByRole("button", { name: "Apply filters" }).click();
    } else {
      await page.getByRole("combobox", { name: "State" }).selectOption("open");
      await expect(page).toHaveURL(/state=open/);
      await page.getByRole("combobox", { name: "Roaster" }).selectOption(String(roasterA!.id));
    }

    await expect(page).toHaveURL(new RegExp(`roaster=${roasterA!.id}`));
    await expect(page.locator("[data-history-count]")).toHaveText("3 of 55 bags");
    await expect(page.getByRole("link", { name: "Washed Gesha Lot 01" }).locator("visible=true").first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Pagination" })).toHaveCount(0);

    // 3. Narrow further with the search input.
    const searchInput = page.getByRole("searchbox", { name: "Search bags" });
    await searchInput.fill("Lot 02");
    await expect(page).toHaveURL(/q=Lot\+02|q=Lot%2002/);
    await expect(page.locator("[data-history-count]")).toHaveText("1 of 55 bags");
    await expect(page.getByRole("link", { name: "Washed Gesha Lot 02" }).locator("visible=true").first()).toBeVisible();
  });
});
