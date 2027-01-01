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
});
