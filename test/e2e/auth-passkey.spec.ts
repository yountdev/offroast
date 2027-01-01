import { attachVirtualAuthenticator, expect, test } from "./fixtures";

test.describe("passkey authentication", () => {
  test("redirects unauthenticated users from protected routes to /login", async ({ page }) => {
    const landing = await page.goto("/");
    expect(landing?.status()).toBe(200);
    expect(landing?.headers()["content-security-policy"]).toBeTruthy();

    await page.goto("/board");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("registers a passkey via CDP virtual authenticator and signs back in", async ({ page, worker, seedAuth }) => {
    await seedAuth();
    const authenticator = await attachVirtualAuthenticator(page);

    try {
      await page.goto("/settings/account");
      await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();
      await expect(page.getByText("No passkeys yet.")).toBeVisible();

      await page.getByRole("button", { name: "Add a passkey" }).click();

      await expect(page.getByText("No passkeys yet.")).toBeHidden();
      await expect(page.getByRole("button", { name: /^Rename/ })).toBeVisible();

      const passkeyRow = await worker.db.prepare("SELECT id, user_id, name FROM passkeys").first<{
        id: string;
        user_id: number;
        name: string;
      }>();
      expect(passkeyRow).not.toBeNull();
      expect(passkeyRow?.user_id).toBe(1);

      // Sign out of this browser.
      await page.locator("#sign-out").getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();

      // Sign back in using the registered passkey against real @simplewebauthn/server verification.
      await page.getByRole("button", { name: "Sign in with a passkey" }).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("link", { name: "Add bag" }).first()).toBeVisible();

      // Verify a fresh passkey session was created in D1 and the passkey's last_used_at was updated.
      const updatedPasskey = await worker.db
        .prepare("SELECT last_used_at FROM passkeys WHERE id = ?")
        .bind(passkeyRow!.id)
        .first<{ last_used_at: string | null }>();
      expect(updatedPasskey?.last_used_at).toBeTruthy();
    } finally {
      await authenticator.dispose();
    }
  });

  test("warns before passkey removal and refreshes devices and recent activity in place", async ({
    page,
    worker,
    seedAuth,
  }) => {
    await seedAuth();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await worker.db
      .prepare(
        "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES ('other-device-hash', 1, 'passkey', ?, ?, 'cookie', 'iPhone Safari')",
      )
      .bind(now.toISOString(), expiresAt)
      .run();

    const authenticator = await attachVirtualAuthenticator(page);
    try {
      await page.goto("/settings/account");
      await page.getByRole("button", { name: "Add a passkey" }).click();
      await expect(page.getByRole("button", { name: /^Remove / })).toBeVisible();

      const devicesSection = page.locator("#devices");
      await expect(devicesSection.getByText("iPhone Safari")).toBeVisible();

      await page.getByRole("button", { name: /^Remove / }).click();
      await expect(page.getByText("Remove this passkey? This signs out your other devices.")).toBeVisible();

      await page.getByRole("button", { name: "Yes, remove" }).click();

      await expect(page.locator("[data-toast-title]").filter({ hasText: /Removed passkey ".+"/ })).toBeVisible();
      await expect(
        page.locator("[data-toast-description]").filter({ hasText: "Your other devices were signed out." }),
      ).toBeVisible();
      await expect(page.locator("#passkeys").getByText("No passkeys yet.")).toBeVisible();
      await expect(devicesSection.getByText("iPhone Safari")).toHaveCount(0);

      await devicesSection.getByText("Show recent activity").click();
      await expect(devicesSection.getByText("Removed a passkey")).toBeVisible();
    } finally {
      await authenticator.dispose();
    }
  });
});
