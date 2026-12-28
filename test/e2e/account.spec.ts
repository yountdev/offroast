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

    await page.goto("/settings/account");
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
