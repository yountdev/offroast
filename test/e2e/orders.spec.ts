import { daysAgoIso, expect, isoTimestampDaysAgo, test } from "./fixtures";

test.describe("price tracking and orders", () => {
  test("enables price tracking on /settings/prices, creates an order, and edits it on /orders/[id]", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    const insertedBag = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Finca Soledad Sidra', 'sealed', ?, 250, ?) RETURNING id",
      )
      .bind(daysAgoIso(6), isoTimestampDaysAgo(6))
      .first<{ id: number }>();
    const bagId = insertedBag?.id;
    expect(bagId).toBeGreaterThan(0);

    // 1. Price tracking is off by default; enable it on /settings/prices.
    await page.goto("/settings/prices");
    await expect(page.getByText("Price tracking is optional and off by default.")).toBeVisible();

    const trackToggle = page.getByRole("switch", { name: "Track prices" });
    await expect(trackToggle).toHaveAttribute("aria-checked", "false");
    await trackToggle.click();

    await expect(page.getByLabel("Currency")).toBeVisible();
    await expect(page.getByRole("button", { name: "New order" })).toBeVisible();

    // 2. Create a new one-off order.
    await page.getByRole("button", { name: "New order" }).click();
    await page.getByLabel("Seller").fill("Sey Coffee");
    await page.locator("#new-order-date").fill(daysAgoIso(5));
    await page.locator("#new-order-total").fill("28.50");
    await page.locator("#new-order-shipping").fill("5.00");
    await page.locator("#new-order-note").fill("Spring release box");
    await page.getByRole("button", { name: "Save order" }).click();

    // 3. Inspect /orders/[id], attach the seeded bag, and edit the order pricing.
    await expect(page).toHaveURL(/\/orders\/\d+$/);
    await expect(page.getByRole("heading", { name: "Sey Coffee order" })).toBeVisible();
    const orderId = Number(page.url().match(/\/orders\/(\d+)$/)?.[1]);
    expect(orderId).toBeGreaterThan(0);

    await page.getByLabel("Attach existing bag").selectOption(String(bagId));
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByRole("link", { name: "Finca Soledad Sidra" })).toBeVisible();

    await page.getByRole("button", { name: "Edit order" }).click();
    await page.locator("#order-total").fill("32.00");
    await page.locator("#order-shipping").fill("6.00");
    await page.getByLabel("Note").fill("Updated spring release total");
    await page.getByRole("button", { name: "Save order" }).click();

    await expect(page.locator("[data-toast-title]", { hasText: "Order saved." })).toBeVisible();

    // 4. Reload /orders/[id] and verify updated pricing and linked bag persist in UI and D1.
    await page.reload();
    await expect(page.getByRole("link", { name: "Finca Soledad Sidra" })).toBeVisible();
    await expect(page.getByText("$32.00").first()).toBeVisible();
    await expect(page.getByText("Updated spring release total")).toBeVisible();

    // Verify the order is listed on /settings/prices as well.
    await page.goto("/settings/prices");
    await expect(page.getByRole("link", { name: /Sey Coffee/ }).first()).toBeVisible();

    const orderRow = await worker.db
      .prepare("SELECT total_cents, shipping_cents, note FROM orders WHERE id = ?")
      .bind(orderId)
      .first<{ total_cents: number; shipping_cents: number; note: string | null }>();
    expect(orderRow).toEqual({
      total_cents: 3200,
      shipping_cents: 600,
      note: "Updated spring release total",
    });

    const linkedBag = await worker.db
      .prepare("SELECT order_id FROM bags WHERE id = ?")
      .bind(bagId)
      .first<{ order_id: number | null }>();
    expect(linkedBag?.order_id).toBe(orderId);
  });
});
