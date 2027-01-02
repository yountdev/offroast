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

  test("attaches a priced bag keeping item-price split and confirms before switching an item-price order to weight", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await worker.db
      .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (1, 'price_tracking', '1')")
      .run();

    const seller = await worker.db
      .prepare("INSERT INTO sellers (user_id, name) VALUES (1, 'Sey Coffee') RETURNING id")
      .first<{ id: number }>();

    const order = await worker.db
      .prepare(
        "INSERT INTO orders (user_id, seller_id, ordered_on, total_cents, shipping_cents) VALUES (1, ?, ?, 5000, 600) RETURNING id",
      )
      .bind(seller!.id, daysAgoIso(5))
      .first<{ id: number }>();
    const orderId = order!.id;

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, order_id, item_cents, updated_at) VALUES (1, 'Kamwangi', 'sealed', ?, 250, ?, 2000, ?)",
      )
      .bind(daysAgoIso(6), orderId, isoTimestampDaysAgo(6))
      .run();

    const pricedBag = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Kii AA', 'sealed', ?, 250, ?) RETURNING id",
      )
      .bind(daysAgoIso(5), isoTimestampDaysAgo(5))
      .first<{ id: number }>();

    const unpricedBag = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Worka Sakaro', 'sealed', ?, 250, ?) RETURNING id",
      )
      .bind(daysAgoIso(4), isoTimestampDaysAgo(4))
      .first<{ id: number }>();

    await page.goto(`/orders/${orderId}`);
    await expect(page.getByText("1 bag, split by item price")).toBeVisible();

    // 1. Attach with an item price -> keeps item-price splitting and persists item_cents.
    await page.getByLabel("Attach existing bag").selectOption(String(pricedBag!.id));
    await page.getByLabel("Item price ($)").fill("24.00");
    await page.getByRole("button", { name: "Attach", exact: true }).click();

    await expect(page.getByText("2 bags, split by item price")).toBeVisible();
    await expect(page.getByRole("link", { name: "Kii AA" })).toBeVisible();
    await expect(page.getByText("$24.00").filter({ visible: true })).toBeVisible();

    const savedPriced = await worker.db
      .prepare("SELECT order_id, item_cents FROM bags WHERE id = ?")
      .bind(pricedBag!.id)
      .first<{ order_id: number | null; item_cents: number | null }>();
    expect(savedPriced).toEqual({ order_id: orderId, item_cents: 2400 });

    // 2. Attach without an item price -> pauses with inline warning, then confirms switch to weight splitting.
    await page.getByLabel("Attach existing bag").selectOption(String(unpricedBag!.id));
    await page.getByRole("button", { name: "Attach", exact: true }).click();

    const confirmGroup = page.getByRole("group", {
      name: "Attaching without a price will switch all bags in this order to weight splitting.",
    });
    await expect(confirmGroup).toBeVisible();

    await confirmGroup.getByRole("button", { name: "Attach & split by weight" }).click();

    await expect(
      page.getByRole("status").filter({
        hasText: "Worka Sakaro to this order. Order now splits by weight",
      }),
    ).toBeVisible();
    await expect(page.getByText("3 bags, split by weight")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Price" })).toHaveCount(0);

    const savedUnpriced = await worker.db
      .prepare("SELECT order_id, item_cents FROM bags WHERE id = ?")
      .bind(unpricedBag!.id)
      .first<{ order_id: number | null; item_cents: number | null }>();
    expect(savedUnpriced).toEqual({ order_id: orderId, item_cents: null });
  });

  test("shows desktop inline return link and Settings active state, and navigates mobile Back to returnTo on direct visit", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await worker.db
      .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (1, 'price_tracking', '1')")
      .run();

    const seller = await worker.db
      .prepare("INSERT INTO sellers (user_id, name) VALUES (1, 'H&S') RETURNING id")
      .first<{ id: number }>();

    const order = await worker.db
      .prepare("INSERT INTO orders (user_id, seller_id, ordered_on, total_cents) VALUES (1, ?, ?, 3200) RETURNING id")
      .bind(seller!.id, daysAgoIso(5))
      .first<{ id: number }>();
    const orderId = order!.id;

    const bag = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, order_id, updated_at) VALUES (1, 'Karimikui AA', 'sealed', ?, 250, ?, ?) RETURNING id",
      )
      .bind(daysAgoIso(6), orderId, isoTimestampDaysAgo(6))
      .first<{ id: number }>();
    const bagId = bag!.id;

    // 1. Desktop direct visit to /orders/[id]: visible Prices return link, hidden [data-back], Settings active.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/orders/${orderId}`);
    const pricesReturn = page.locator("main").getByRole("link", { name: "Prices", exact: true });
    await expect(pricesReturn).toBeVisible();
    await expect(pricesReturn).toHaveAttribute("href", "/settings/prices");
    await expect(page.locator("header [data-settings-link]")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("header [data-back]")).toBeHidden();

    // 2. Desktop visit from a linked bag (?from=/bags/[id]): inline link labeled with bag name.
    await page.goto(`/orders/${orderId}?from=${encodeURIComponent(`/bags/${bagId}`)}`);
    const bagReturn = page.locator("main a.row-action").first();
    await expect(bagReturn).toBeVisible();
    await expect(bagReturn).toHaveText("Karimikui AA");
    await expect(bagReturn).toHaveAttribute("href", `/bags/${bagId}`);

    // 3. Mobile direct visit (history depth 0): inline link hidden, header [data-back] visible, TabBar Settings active, Back navigates to returnTo.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/orders/${orderId}?from=${encodeURIComponent(`/bags/${bagId}`)}`);
    await expect(page.locator("main a.row-action").first()).toBeHidden();
    const mobileBack = page.locator("header a[data-back]");
    await expect(mobileBack).toBeVisible();
    await expect(mobileBack).toHaveAttribute("href", `/bags/${bagId}`);
    await expect(page.locator("nav[data-tabbar]").getByRole("link", { name: "Settings", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await mobileBack.click();
    await expect(page).toHaveURL(new RegExp(`/bags/${bagId}$`));
  });
});
