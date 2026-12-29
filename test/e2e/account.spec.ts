import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

test.describe("account export and deletion recovery", () => {
  test("exports account data as JSON containing seeded bags", async ({ page, worker, seedAuth }) => {
    await seedAuth();

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Worka Sakaro', 'open', '2026-12-15', 250, '2026-12-20T00:00:00.000Z')",
      )
      .run();

    await page.goto("/settings/data");
    const exportLink = page.getByRole("link", { name: "Export everything" });
    await exportLink.scrollIntoViewIfNeeded();
    await expect(exportLink).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
    expect(download.suggestedFilename()).toMatch(/\.json$/);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();

    const payload = JSON.parse(await readFile(downloadPath!, "utf8")) as {
      format: string;
      bags: Array<{ name: string; state: string; amount_g: number }>;
    };
    expect(payload.format).toBe("offroast");
    expect(payload.bags).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Worka Sakaro", state: "open", amount_g: 250 })]),
    );
  });

  test("previews and restores an exported JSON backup in merge and replace modes", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    await page.goto("/settings/data");
    await expect(page.getByText("Data backup")).toBeVisible();
    await expect(page.getByText(/Bag photos are not included/i).first()).toBeVisible();

    await page.getByRole("button", { name: "Restore" }).click();

    const sampleBackup = {
      format: "offroast",
      version: 1,
      exported_at: "2026-12-28T00:00:00.000Z",
      roasters: [{ id: 1, name: "Sey", rest_min_days: 10 }],
      origins: [{ id: 1, name: "Ethiopia" }],
      tags: [{ id: 1, kind: "processing", name: "Washed", family: null }],
      bags: [
        {
          id: 1,
          name: "Worka Sakaro",
          state: "open",
          amount_g: 250,
          roaster_id: 1,
          origin_id: 1,
          roast_date: "2026-12-15",
        },
      ],
      bag_tags: [{ bag_id: 1, tag_id: 1, position: null }],
      freezes: [],
      bag_notes: [{ id: 1, bag_id: 1, body: "Floral and clean", created_at: "2026-12-18T12:00:00.000Z" }],
      orders: [],
      settings: { weekly_grams: 300 },
    };

    const fileInput = page.getByLabel("Backup JSON file");
    await fileInput.setInputFiles({
      name: "offroast-2026-12-28.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sampleBackup, null, 2)),
    });

    await expect(page.getByText("offroast-2026-12-28.json")).toBeVisible();
    await expect(page.getByText(/1 bag, 1 roaster, 1 origin, 1 tag, 1 note, Settings included/)).toBeVisible();
    await expect(page.getByText("Merge with existing data")).toBeVisible();
    await expect(page.getByText("Replace account data")).toBeVisible();

    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(page.getByRole("checkbox", { name: /Worka Sakaro/ })).toBeChecked();
    await page.getByRole("button", { name: /^Merge/ }).click();
    await expect(page.locator("#restore-drawer").getByText(/Restored 1 bag/)).toBeVisible();

    const restoredBag = await worker.db
      .prepare("SELECT name, state, amount_g FROM bags WHERE user_id = 1")
      .first<{ name: string; state: string; amount_g: number }>();
    expect(restoredBag).toEqual({ name: "Worka Sakaro", state: "open", amount_g: 250 });
  });

  test("schedules account deletion and recovers the account on /closing", async ({ page, worker, seedAuth }) => {
    await seedAuth();

    await page.goto("/settings/account");
    const deleteSection = page.locator("#delete-account");
    await deleteSection.scrollIntoViewIfNeeded();

    await deleteSection.getByRole("button", { name: "Delete account" }).click();
    await deleteSection.getByLabel("Type owner@example.com to confirm").fill("owner@example.com");
    await deleteSection.getByRole("button", { name: "Delete my account" }).click();

    await expect(page).toHaveURL(/\/account-deleted$/);

    const deletingRow = await worker.db
      .prepare("SELECT deleting_at FROM users WHERE id = 1")
      .first<{ deleting_at: string | null }>();
    expect(deletingRow?.deleting_at).toBeTruthy();

    // Sign back in while the account is in the 7-day grace period; middleware must redirect to /closing.
    await seedAuth();
    await page.goto("/");
    await expect(page).toHaveURL(/\/closing$/);
    await expect(page.getByRole("heading", { name: "Account set to be deleted" })).toBeVisible();

    // Recover the account via the /closing form action.
    await page.getByRole("button", { name: "Keep my account" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Add bag" }).first()).toBeVisible();

    const recoveredRow = await worker.db
      .prepare("SELECT deleting_at FROM users WHERE id = 1")
      .first<{ deleting_at: string | null }>();
    expect(recoveredRow?.deleting_at).toBeNull();
  });
});
