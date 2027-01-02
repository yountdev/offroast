import { daysAgoIso, expect, isoTimestampDaysAgo, test } from "./fixtures";

test.describe("board drag-and-drop", () => {
  test("drags a sealed bag to the open column and persists the state change in D1", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Finca Hartmann Gesha', 'sealed', ?, 250, ?)",
      )
      .bind(daysAgoIso(12), isoTimestampDaysAgo(10))
      .run();

    await page.goto("/board");

    const sealedCol = page.locator('[data-board-column="sealed"]');
    const openCol = page.locator('[data-board-column="open"]');
    const card = sealedCol.locator('[data-board-card][data-bag-name="Finca Hartmann Gesha"]');

    await expect(card).toBeVisible();
    await expect(sealedCol.locator("[data-count]")).toHaveText("1");
    await expect(openCol.locator("[data-count]")).toHaveText("0");

    const cardBox = await card.boundingBox();
    const openBox = await openCol.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(openBox).not.toBeNull();

    // Drag from the card's non-link area (right side) past the mouse drag threshold into the open column.
    const startX = cardBox!.x + cardBox!.width - 12;
    const startY = cardBox!.y + cardBox!.height / 2;
    const endX = openBox!.x + openBox!.width / 2;
    const endY = openBox!.y + Math.min(120, openBox!.height / 2);

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 14, startY, { steps: 3 });
    await page.mouse.move(endX, endY, { steps: 12 });
    await page.mouse.up();

    await expect(openCol.locator('[data-board-card][data-bag-name="Finca Hartmann Gesha"]')).toBeVisible();
    await expect(sealedCol.locator("[data-count]")).toHaveText("0");
    await expect(openCol.locator("[data-count]")).toHaveText("1");

    // Reload and confirm the transition was saved to D1 via real actions.bags.update.
    await page.reload();
    await expect(
      page.locator('[data-board-column="open"] [data-board-card][data-bag-name="Finca Hartmann Gesha"]'),
    ).toBeVisible();

    const row = await worker.db
      .prepare("SELECT state, opened_on FROM bags WHERE name = 'Finca Hartmann Gesha'")
      .first<{ state: string; opened_on: string | null }>();
    expect(row?.state).toBe("open");
    expect(row?.opened_on).toBeTruthy();
  });

  test("renders the shared empty-collection state on /board for new and returning users", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    // New user with zero bags total
    await page.goto("/board");
    await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Add your first bag" })).toBeVisible();
    await expect(page.getByText("Enter its roast date and Off Roast starts counting the days rested.")).toBeVisible();
    const addLink = page.locator('[data-empty-collection] a[href="/add"]');
    await expect(addLink).toHaveText("Add a bag");
    await expect(page.locator("[data-board]")).toHaveCount(0);
    await expect(page.locator("[data-board-tabs]")).toHaveCount(0);

    // Returning user with a historical empty bag
    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, emptied_on, updated_at) VALUES (1, 'Past Bag', 'empty', ?, 250, ?, ?)",
      )
      .bind(daysAgoIso(30), daysAgoIso(5), isoTimestampDaysAgo(5))
      .run();

    await page.reload();
    await expect(page.getByRole("heading", { name: "No bags on hand" })).toBeVisible();
    await expect(
      page.getByText("Add your next bag with its roast date and Off Roast starts counting the days rested."),
    ).toBeVisible();
    await expect(page.locator('[data-empty-collection] a[href="/add"]')).toHaveText("Add a bag");
    await expect(page.locator("[data-board]")).toHaveCount(0);
    await expect(page.locator("[data-board-tabs]")).toHaveCount(0);
  });

  test("shows desktop drag hint in empty Open column at >= 64rem and omits it below 64rem", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Sealed Only', 'sealed', ?, 250, ?)",
      )
      .bind(daysAgoIso(10), isoTimestampDaysAgo(10))
      .run();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/board");

    const openPlaceholder = page.locator('[data-board-column="open"] [data-empty-placeholder]');
    await expect(openPlaceholder).toBeVisible();
    expect((await openPlaceholder.innerText()).trim()).toBe("No open bags. Drag one here.");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-board-tab="open"]').click();
    await expect(openPlaceholder).toBeVisible();
    expect((await openPlaceholder.innerText()).trim()).toBe("No open bags");
  });

  test("emptying the last on-hand bag transitions cleanly to the empty-collection card", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, opened_on, updated_at) VALUES (1, 'Last Open Bag', 'open', ?, 250, ?, ?)",
      )
      .bind(daysAgoIso(14), daysAgoIso(2), isoTimestampDaysAgo(2))
      .run();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/board");

    const card = page.locator('[data-board-column="open"] [data-board-card][data-bag-name="Last Open Bag"]');
    await expect(card).toBeVisible();

    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();

    const startX = cardBox!.x + cardBox!.width - 12;
    const startY = cardBox!.y + cardBox!.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 16, startY, { steps: 3 });

    const emptyTarget = page.locator('[data-dock-target="empty"]');
    await expect(emptyTarget).toBeVisible();
    const dockBox = await emptyTarget.boundingBox();
    expect(dockBox).not.toBeNull();

    await page.mouse.move(dockBox!.x + dockBox!.width / 2, dockBox!.y + dockBox!.height / 2, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByRole("heading", { name: "No bags on hand" })).toBeVisible();
    await expect(page.locator('[data-empty-collection] a[href="/add"]')).toHaveText("Add a bag");
    await expect(page.locator("[data-board]")).toHaveCount(0);
    await expect(page.getByText("Couldn’t refresh the board.")).toHaveCount(0);
  });
});
