import sharp from "sharp";
import type { Page } from "playwright/test";
import { daysAgoIso, expect, isoTimestampDaysAgo, test } from "./fixtures";

async function openEditBag(page: Page) {
  const editLink = page.getByRole("link", { name: "Edit", exact: true });
  if (await editLink.isVisible()) {
    await editLink.click();
    return;
  }
  await page.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
}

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
    await page.getByLabel("Roast date", { exact: true }).fill(daysAgoIso(10));
    await page.getByLabel("Weight (g)").fill("250");
    await page.getByRole("button", { name: "Add bag", exact: true }).click();

    await expect(page).toHaveURL(/\/bags\/\d+$/);
    await expect(page.getByRole("heading", { name: "Kamwangi AA" })).toBeVisible();
    await expect(page.getByText("250g")).toBeVisible();

    const bagUrl = page.url();
    const bagId = Number(bagUrl.match(/\/bags\/(\d+)$/)?.[1]);
    expect(bagId).toBeGreaterThan(0);

    // 2. Edit the bag via /bags/:id/edit.
    await openEditBag(page);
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
    await openEditBag(page);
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

  test("renders an unclipped inset focus ring on the lightbox close button when opened with Enter", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    const imageKey = "bags/lightbox-focus-test.png";
    const photoBytes = await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 28, g: 24, b: 22 } },
    })
      .png()
      .toBuffer();

    await worker.bucket.put(imageKey, photoBytes, {
      httpMetadata: { contentType: "image/png" },
    });

    const inserted = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, image_key, updated_at) VALUES (1, 'Lightbox Focus Test', 'sealed', ?, 250, ?, ?) RETURNING id",
      )
      .bind(daysAgoIso(10), imageKey, isoTimestampDaysAgo(10))
      .first<{ id: number }>();
    const bagId = inserted?.id;
    expect(bagId).toBeGreaterThan(0);

    await page.goto(`/bags/${bagId}`);

    const enlargeButton = page.getByRole("button", { name: "Enlarge bag photo" });
    await expect(enlargeButton).toBeVisible();
    await expect(page.locator("img.bag-photo")).toBeVisible();

    await enlargeButton.focus();
    await page.keyboard.press("Enter");

    const dialog = page.locator("dialog[open]");
    const closeButton = dialog.getByRole("button", { name: "Close photo" });
    await expect(dialog).toBeVisible();
    await expect(closeButton).toBeFocused();

    const metrics = await closeButton.evaluate((btn) => {
      const dlg = btn.closest("dialog");
      const btnRect = btn.getBoundingClientRect();
      const dlgRect = dlg ? dlg.getBoundingClientRect() : null;
      const style = getComputedStyle(btn);
      const after = getComputedStyle(btn, "::after");
      return {
        focusVisible: btn.matches(":focus-visible"),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        outlineOffset: Number.parseFloat(style.outlineOffset),
        afterContent: after.content,
        afterPointerEvents: after.pointerEvents,
        afterBorderStyle: after.borderTopStyle,
        afterBorderWidth: Number.parseFloat(after.borderTopWidth),
        btnRect: {
          top: btnRect.top,
          right: btnRect.right,
          bottom: btnRect.bottom,
          left: btnRect.left,
        },
        dlgRect: dlgRect
          ? {
              top: dlgRect.top,
              right: dlgRect.right,
              bottom: dlgRect.bottom,
              left: dlgRect.left,
            }
          : null,
      };
    });

    expect(metrics.focusVisible).toBe(true);
    expect(metrics.outlineStyle).toBe("solid");
    expect(metrics.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(metrics.outlineOffset).toBeLessThan(0);

    // Outer edge of the outline (distance outside the border box is outlineOffset + outlineWidth).
    const outerSpread = metrics.outlineOffset + metrics.outlineWidth;
    expect(metrics.dlgRect).not.toBeNull();
    expect(metrics.btnRect.left - outerSpread).toBeGreaterThanOrEqual(metrics.dlgRect!.left);
    expect(metrics.btnRect.top - outerSpread).toBeGreaterThanOrEqual(metrics.dlgRect!.top);
    expect(metrics.btnRect.right + outerSpread).toBeLessThanOrEqual(metrics.dlgRect!.right);
    expect(metrics.btnRect.bottom + outerSpread).toBeLessThanOrEqual(metrics.dlgRect!.bottom);

    // Contrasting ::after halo paints above the photo without capturing pointer events.
    expect(metrics.afterContent).not.toBe("none");
    expect(metrics.afterPointerEvents).toBe("none");
    expect(metrics.afterBorderStyle).toBe("solid");
    expect(metrics.afterBorderWidth).toBeGreaterThanOrEqual(2);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("applies dark-mode photo dimming to form previews while leaving lightbox and picker unfiltered", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    const imageKey = "bags/dark-dimming-test.png";
    const photoBytes = await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 235, g: 228, b: 220 } },
    })
      .png()
      .toBuffer();

    await worker.bucket.put(imageKey, photoBytes, {
      httpMetadata: { contentType: "image/png" },
    });

    const inserted = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, amount_g, product_url, image_key, updated_at) VALUES (1, 'Dark Dimming Test', 'sealed', ?, 250, 'https://example.com/coffee', ?, ?) RETURNING id",
      )
      .bind(daysAgoIso(10), imageKey, isoTimestampDaysAgo(10))
      .first<{ id: number }>();
    const bagId = inserted?.id;
    expect(bagId).toBeGreaterThan(0);

    const readPhotoStyles = (el: HTMLImageElement) => {
      const style = getComputedStyle(el);
      return {
        filter: style.filter,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        borderRadius: style.borderRadius,
      };
    };

    await page.emulateMedia({ colorScheme: "dark" });

    // 1. Bag detail card thumbnail (dimmed + outline) and enlarged lightbox (unfiltered + outline).
    await page.goto(`/bags/${bagId}`);
    const cardPhoto = page.locator("img.bag-photo");
    await expect(cardPhoto).toBeVisible();
    const cardDark = await cardPhoto.evaluate(readPhotoStyles);
    expect(cardDark.filter).not.toBe("none");
    expect(cardDark.outlineStyle).toBe("solid");
    expect(cardDark.outlineWidth).toBe("1px");
    expect(cardDark.outlineOffset).toBe("-1px");

    await page.getByRole("button", { name: "Enlarge bag photo" }).click();
    const lightboxPhoto = page.locator("dialog[open] img.bag-photo-lightbox");
    await expect(lightboxPhoto).toBeVisible();
    const lightboxDark = await lightboxPhoto.evaluate(readPhotoStyles);
    expect(lightboxDark.filter).toBe("none");
    expect(lightboxDark.outlineStyle).toBe("solid");
    expect(lightboxDark.outlineWidth).toBe("1px");
    expect(lightboxDark.outlineOffset).toBe("-1px");
    expect(lightboxDark.borderRadius).not.toBe("4px");

    // 2. Edit bag preview image (dimmed + outline) and product-page photo picker (unfiltered + outline).
    const bagImageUrl = `/api/bags/${bagId}/image?v=1`;
    await page.route("**/_actions/bags.listImages*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json+devalue",
        body: JSON.stringify([{ urls: 1 }, [2, 3], `${bagImageUrl}&choice=1`, `${bagImageUrl}&choice=2`]),
      }),
    );

    await page.goto(`/bags/${bagId}/edit`);
    const editPreview = page.locator("[data-photo-preview] img");
    await expect(editPreview).toBeVisible();
    const editDark = await editPreview.evaluate(readPhotoStyles);
    expect(editDark.filter).toBe(cardDark.filter);
    expect(editDark.outlineStyle).toBe("solid");
    expect(editDark.outlineWidth).toBe("1px");
    expect(editDark.outlineOffset).toBe("-1px");

    await page.getByRole("button", { name: "Change image" }).click();
    const pickerChoice = page.locator("[data-photo-choice] img").first();
    await expect(pickerChoice).toBeVisible();
    const pickerDark = await pickerChoice.evaluate(readPhotoStyles);
    expect(pickerDark.filter).toBe("none");
    expect(pickerDark.outlineStyle).toBe("solid");
    expect(pickerDark.outlineWidth).toBe("1px");
    expect(pickerDark.outlineOffset).toBe("-1px");

    // Light mode leaves the edit preview unfiltered.
    await page.emulateMedia({ colorScheme: "light" });
    const editLight = await editPreview.evaluate(readPhotoStyles);
    expect(editLight.filter).toBe("none");

    // 3. Add bag staged preview image (dimmed + outline).
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/add");
    await page.locator('input[type="file"]').setInputFiles({
      name: "staged-photo.png",
      mimeType: "image/png",
      buffer: TINY_PNG,
    });
    const stagedPreview = page.locator("[data-photo-preview] img");
    await expect(stagedPreview).toBeVisible();
    const stagedDark = await stagedPreview.evaluate(readPhotoStyles);
    expect(stagedDark.filter).toBe(cardDark.filter);
    expect(stagedDark.outlineStyle).toBe("solid");
    expect(stagedDark.outlineWidth).toBe("1px");
    expect(stagedDark.outlineOffset).toBe("-1px");
  });

  test("adds and edits tasting notes, finishes a bag, removes its photo from R2, and deletes with undo", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();

    const imageKey = "bags/cleanup-photo.png";
    await worker.bucket.put(imageKey, TINY_PNG, {
      httpMetadata: { contentType: "image/png" },
    });

    const inserted = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, state, roast_date, opened_on, amount_g, image_key, updated_at) VALUES (1, 'Kirinyaga Peaberry', 'open', ?, ?, 250, ?, ?) RETURNING id",
      )
      .bind(daysAgoIso(14), daysAgoIso(4), imageKey, isoTimestampDaysAgo(4))
      .first<{ id: number }>();
    const bagId = inserted?.id;
    expect(bagId).toBeGreaterThan(0);

    await page.goto(`/bags/${bagId}`);
    await expect(page.getByRole("heading", { name: "Kirinyaga Peaberry" })).toBeVisible();

    // 1. Add a tasting note and verify persistence across reload and in D1.
    const newNoteInput = page.getByLabel("New note");
    await newNoteInput.fill("Blackcurrant acidity with a clean syrupy finish.");
    await page.getByRole("button", { name: "Save note" }).click();

    const savedNote = page.locator("[data-note]");
    await expect(savedNote.getByText("Blackcurrant acidity with a clean syrupy finish.")).toBeVisible();
    await page.reload();
    await expect(savedNote.getByText("Blackcurrant acidity with a clean syrupy finish.")).toBeVisible();

    // Edit the saved note.
    await savedNote.locator("[data-edit]").click();
    const editNoteBox = savedNote.locator("textarea");
    await editNoteBox.fill("Blackcurrant and bergamot, sweeter as it cools.");
    await savedNote.getByRole("button", { name: "Save", exact: true }).click();
    // Saving refreshes the page. The toast shows once the new one is in, so the menu below isn't swapped out.
    await expect(page.locator("[data-toast-title]", { hasText: "Note saved." })).toBeVisible();
    await expect(savedNote.getByText("Blackcurrant and bergamot, sweeter as it cools.")).toBeVisible();

    const noteRow = await worker.db
      .prepare("SELECT body FROM bag_notes WHERE bag_id = ?")
      .bind(bagId)
      .first<{ body: string }>();
    expect(noteRow?.body).toBe("Blackcurrant and bergamot, sweeter as it cools.");

    // 2. Finish the bag via the bag actions menu ("Mark empty") and verify D1 state + emptied_on.
    await page.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Mark empty" }).click();

    await expect(page.locator(".chip", { hasText: /^Empty$/ })).toBeVisible();
    const finishedRow = await worker.db
      .prepare("SELECT state, emptied_on FROM bags WHERE id = ?")
      .bind(bagId)
      .first<{ state: string; emptied_on: string | null }>();
    expect(finishedRow?.state).toBe("empty");
    expect(finishedRow?.emptied_on).toBeTruthy();

    // 3. Remove the bag photo on /bags/:id/edit and verify both D1 image_key and R2 object are cleared.
    await openEditBag(page);
    await expect(page).toHaveURL(new RegExp(`/bags/${bagId}/edit$`));
    await expect(page.locator("[data-photo-preview] img")).toBeVisible();
    // The photo is server rendered, so wait for its buttons to work.
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);

    await page.getByRole("button", { name: "Remove image" }).click();
    await page.getByRole("button", { name: "Yes, remove" }).click();

    await expect(page.locator("[data-toast-title]", { hasText: "Photo removed." })).toBeVisible();
    await expect(page.locator("[data-photo-preview] img")).toHaveCount(0);

    const clearedPhotoRow = await worker.db
      .prepare("SELECT image_key FROM bags WHERE id = ?")
      .bind(bagId)
      .first<{ image_key: string | null }>();
    expect(clearedPhotoRow?.image_key).toBeNull();
    expect(await worker.bucket.get(imageKey)).toBeNull();

    // 4. Delete the bag and click Undo on the toast to restore it.
    const deleteSection = page.locator("section", { has: page.getByRole("heading", { name: "Delete bag" }) });
    await deleteSection.scrollIntoViewIfNeeded();
    await deleteSection.getByRole("button", { name: "Delete bag" }).click();
    await deleteSection.getByRole("button", { name: "Yes, delete" }).click();

    await expect(page).toHaveURL(/\/all$/);
    const toast = page.locator("[data-toast]");
    await expect(toast).toBeVisible();
    await expect(toast.locator("[data-toast-title]")).toHaveText("Deleted");
    await expect(toast).toContainText("Kirinyaga Peaberry");

    const deletedCount = await worker.db
      .prepare("SELECT COUNT(*) AS n FROM bags WHERE id = ?")
      .bind(bagId)
      .first<{ n: number }>();
    expect(deletedCount?.n).toBe(0);

    await toast.locator("[data-toast-action]", { hasText: "Undo" }).click();
    await expect(page.getByRole("link", { name: "Kirinyaga Peaberry" }).locator("visible=true").first()).toBeVisible();

    const restoredRow = await worker.db
      .prepare("SELECT name, state FROM bags WHERE name = 'Kirinyaga Peaberry'")
      .first<{ name: string; state: string }>();
    expect(restoredRow).toEqual({ name: "Kirinyaga Peaberry", state: "empty" });
  });

  test("adds, reorders, and removes tasting notes inline in the Coffee panel", async ({ page, worker, seedAuth }) => {
    const { userId } = await seedAuth();
    const { meta } = await worker.db
      .prepare(
        "INSERT INTO bags (user_id, name, amount_g, state, roast_date) VALUES (?, 'Worka Sakaro', 250, 'open', ?)",
      )
      .bind(userId, daysAgoIso(14))
      .run();
    const bagId = Number(meta.last_row_id);

    await page.goto(`/bags/${bagId}`);
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);

    // Minimal bag with zero tasting notes still renders Coffee panel and Add notes button.
    await expect(page.getByRole("heading", { name: "Coffee", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add notes" }).click();

    const combobox = page.getByRole("combobox", { name: "Tasting notes" });
    await expect(combobox).toBeFocused();
    await combobox.fill("Bergamot");
    await combobox.press("Enter");
    await combobox.fill("White peach");
    await combobox.press("Enter");
    await combobox.fill("Jasmine");
    await combobox.press("Enter");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("[data-toast-title]", { hasText: "Tasting notes saved." })).toBeVisible();
    await expect(page.locator("[data-tag-item]")).toHaveText(["Bergamot", "White peach", "Jasmine"]);

    // Edit again: reorder Jasmine earlier and remove Bergamot.
    await page.getByRole("button", { name: /Edit tasting notes/i }).click();
    await page.getByRole("button", { name: "Jasmine", exact: true }).click();
    await page.getByRole("button", { name: /Earlier/i }).click();
    await page.getByRole("button", { name: "Remove Bergamot" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.locator("[data-tag-item]")).toHaveText(["Jasmine", "White peach"]);

    // Verify persistence across reload.
    await page.reload();
    await expect(page.locator("[data-tag-item]")).toHaveText(["Jasmine", "White peach"]);
  });
});
