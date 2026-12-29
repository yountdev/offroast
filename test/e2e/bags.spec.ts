import { expect, test } from "./fixtures";

// Valid 1x1 solid terracotta PNG (68 bytes).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

test.describe("bags, frozen doses, and R2 photo upload", () => {
  test("adds a bag, edits it, freezes and thaws doses, and uploads a photo to R2", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    // 1. Add a bag via /add.
    await page.goto("/add");
    await expect(page.getByRole("heading", { name: "Add a bag" })).toBeVisible();

    await page.getByLabel("Name").fill("Kamwangi AA");
    await page.getByLabel("Roast date", { exact: true }).fill("2026-12-20");
    await page.getByLabel("Weight (g)").fill("250");
    await page.getByRole("button", { name: "Add bag", exact: true }).click();

    await expect(page).toHaveURL(/\/bags\/\d+$/);
    await expect(page.getByRole("heading", { name: "Kamwangi AA" })).toBeVisible();
    await expect(page.getByText("250g")).toBeVisible();

    const bagUrl = page.url();
    const bagId = Number(bagUrl.match(/\/bags\/(\d+)$/)?.[1]);
    expect(bagId).toBeGreaterThan(0);

    // 2. Edit the bag via /bags/:id/edit.
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page).toHaveURL(new RegExp(`/bags/${bagId}/edit$`));

    await page.getByLabel("Name").fill("Kamwangi AA Reserve");
    await page.getByLabel("Weight (g)").fill("200");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(new RegExp(`/bags/${bagId}$`));
    await expect(page.getByRole("heading", { name: "Kamwangi AA Reserve" })).toBeVisible();
    await expect(page.getByText("200g")).toBeVisible();
    await expect(page.locator("[data-toast-title]", { hasText: "Saved." })).toBeVisible();

    // Verify persistence across a full reload.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Kamwangi AA Reserve" })).toBeVisible();

    // 3. Open the bag, freeze as doses, then thaw doses.
    await page.getByRole("button", { name: "Open bag" }).click();
    await expect(page.getByRole("button", { name: "Open bag" })).toBeHidden();
    await expect(page.locator(".chip", { hasText: /^Open$/ })).toBeVisible();

    await page.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Freeze doses" }).click();

    await expect(page.getByText("Frozen as doses", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Thaw doses" })).toBeVisible();

    await page.getByRole("button", { name: "Thaw doses" }).click();
    await expect(page.getByText("Frozen as doses", { exact: true })).toBeHidden();
    await expect(page.locator("[data-toast-title]", { hasText: "Thawed" })).toBeVisible();

    const activeFreezes = await worker.db
      .prepare("SELECT COUNT(*) AS n FROM freezes WHERE bag_id = ? AND ended_on IS NULL")
      .bind(bagId)
      .first<{ n: number }>();
    expect(activeFreezes?.n).toBe(0);

    // 4. Upload a photo on /bags/:id/edit and verify R2 storage + rendering on /bags/:id.
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page).toHaveURL(new RegExp(`/bags/${bagId}/edit$`));

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "bag-photo.png",
      mimeType: "image/png",
      buffer: TINY_PNG,
    });

    await expect(page.getByRole("button", { name: "Remove image" })).toBeVisible();
    await expect(page.locator("[data-photo-preview] img")).toBeVisible();

    const row = await worker.db
      .prepare("SELECT image_key FROM bags WHERE id = ?")
      .bind(bagId)
      .first<{ image_key: string | null }>();
    expect(row?.image_key).toBeTruthy();

    const r2Object = await worker.bucket.get(row!.image_key!);
    expect(r2Object).not.toBeNull();
    expect(r2Object!.size).toBeGreaterThan(0);

    await page.goto(`/bags/${bagId}`);
    const detailPhoto = page.locator("img.bag-photo");
    await expect(detailPhoto).toBeVisible();
    const naturalWidth = await detailPhoto.evaluate((img: HTMLImageElement) => img.naturalWidth);
    expect(naturalWidth).toBeGreaterThan(0);
  });
});
