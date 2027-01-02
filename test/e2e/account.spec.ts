import { readFile } from "node:fs/promises";
import { daysAgoIso, expect, isoTimestampDaysAgo, test } from "./fixtures";

test.describe("account export and deletion recovery", () => {
  test("exports account data as JSON containing seeded bags", async ({ page, worker, seedAuth }) => {
    await seedAuth();

    await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, updated_at) VALUES (1, 'Worka Sakaro', 'open', ?, 250, ?)",
      )
      .bind(daysAgoIso(15), isoTimestampDaysAgo(10))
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

  test("previews and restores an exported JSON backup after review", async ({ page, worker, seedAuth }) => {
    await seedAuth();

    await page.goto("/settings/data");
    await expect(page.getByText("Data backup")).toBeVisible();
    await expect(page.getByText(/Bag photos are not included/i).first()).toBeVisible();

    // Astro drops `ssr` once an island has hydrated; an earlier click does nothing.
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
    await page.getByRole("button", { name: "Restore" }).click();

    const backupDate = daysAgoIso(2);
    const backupFilename = `offroast-${backupDate}.json`;
    const sampleBackup = {
      format: "offroast",
      version: 1,
      exported_at: isoTimestampDaysAgo(2),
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
          roast_date: daysAgoIso(15),
        },
      ],
      bag_tags: [{ bag_id: 1, tag_id: 1, position: null }],
      freezes: [],
      bag_notes: [{ id: 1, bag_id: 1, body: "Floral and clean", created_at: isoTimestampDaysAgo(12, "12:00:00.000Z") }],
      orders: [],
      settings: { weekly_grams: 300 },
    };

    const fileInput = page.getByLabel("Backup JSON file");
    await fileInput.setInputFiles({
      name: backupFilename,
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sampleBackup, null, 2)),
    });

    await expect(page.getByText(backupFilename)).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /New bags/ })).toBeChecked();
    await page.getByRole("button", { name: "Show new bags" }).click();
    await expect(page.getByRole("checkbox", { name: /Worka Sakaro/ })).toBeChecked();
    await page.getByRole("button", { name: /^Merge/ }).click();
    await expect(page.locator("#restore-drawer").getByText(/Restored 1 bag/)).toBeVisible();

    const restoredBag = await worker.db
      .prepare("SELECT name, state, amount_g FROM bags WHERE user_id = 1")
      .first<{ name: string; state: string; amount_g: number }>();
    expect(restoredBag).toEqual({ name: "Worka Sakaro", state: "open", amount_g: 250 });
  });

  test("keeps a single top divider above Restore from backup when export builder is open", async ({
    page,
    seedAuth,
  }) => {
    await seedAuth();

    await page.goto("/settings/data");
    const exportSection = page.locator("#export");
    await exportSection.scrollIntoViewIfNeeded();
    await expect(exportSection.locator("astro-island:first-of-type:not([ssr])")).toHaveCount(1);

    await exportSection.getByRole("button", { name: "Choose" }).click();

    const builder = page.locator("#export-builder");
    await expect(builder).toBeVisible();

    const restoreRow = exportSection.locator(".settings-row", { hasText: "Restore from backup" });
    await expect(restoreRow).toBeVisible();

    const dividers = await page.evaluate(() => {
      const builderEl = document.querySelector("#export-builder");
      const restoreEl = builderEl?.nextElementSibling;
      if (!builderEl || !restoreEl) return null;
      const builderStyle = getComputedStyle(builderEl);
      const restoreStyle = getComputedStyle(restoreEl);
      return {
        builderBorderTop: builderStyle.borderTopWidth,
        builderBorderBottom: builderStyle.borderBottomWidth,
        restoreRowBorderTop: restoreStyle.borderTopWidth,
        restoreRowBorderTopStyle: restoreStyle.borderTopStyle,
      };
    });

    expect(dividers).toEqual({
      builderBorderTop: "1px",
      builderBorderBottom: "0px",
      restoreRowBorderTop: "1px",
      restoreRowBorderTopStyle: "solid",
    });

    await exportSection.getByRole("button", { name: "Restore" }).click();
    const restoreDrawer = page.locator("#restore-drawer");
    await expect(restoreDrawer).toBeVisible();

    const drawerDividers = await page.evaluate(() => {
      const restoreEl = document.querySelector("#export-builder")?.nextElementSibling;
      const drawerEl = document.querySelector("#restore-drawer");
      if (!restoreEl || !drawerEl) return null;
      return {
        restoreRowBorderBottom: getComputedStyle(restoreEl).borderBottomWidth,
        drawerBorderTop: getComputedStyle(drawerEl).borderTopWidth,
      };
    });

    expect(drawerDividers).toEqual({
      restoreRowBorderBottom: "0px",
      drawerBorderTop: "1px",
    });
  });

  test("schedules account deletion and recovers the account on /closing", async ({ page, worker, seedAuth }) => {
    await seedAuth();

    await page.goto("/settings/account");
    const deleteSection = page.locator("#delete-account");
    await deleteSection.scrollIntoViewIfNeeded();
    await expect(deleteSection.locator("astro-island:not([ssr])")).toHaveCount(1);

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
