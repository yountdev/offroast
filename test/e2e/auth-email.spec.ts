import { expect, extractMagicLink, extractVerificationCode, test } from "./fixtures";

test.describe("email authentication and step-up re-authentication", () => {
  test("signs in an existing member via magic link at /login/email", async ({ page, worker }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await page.getByLabel("Email").fill("owner@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();

    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const email = await worker.waitForSentEmail((msg) => msg.text.includes("/login/email#t="));
    const magicLink = extractMagicLink(email);
    expect(magicLink).toContain("/login/email#t=");

    await page.goto(magicLink);
    await expect(page.getByRole("heading", { name: "Confirm sign-in" })).toBeVisible();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();

    const sessionRow = await worker.db
      .prepare("SELECT user_id, method FROM sessions WHERE user_id = 1")
      .first<{ user_id: number; method: string }>();
    expect(sessionRow).toEqual({ user_id: 1, method: "email" });
  });

  test("signs in an existing member via the 8-character verification code", async ({ page, worker }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("owner@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const email = await worker.waitForSentEmail((msg) => msg.text.includes("/login/email#t="));
    const code = extractVerificationCode(email);

    await page.getByLabel("Or enter the code from your email.").fill(code);
    await page.getByRole("button", { name: "Sign in with code" }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();
  });

  test("creates a new account via /signup and /signup/email", async ({ page, worker }) => {
    await worker.db
      .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')")
      .run();

    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();

    const newEmail = "roaster-member@example.com";
    await page.getByLabel("Email").fill(newEmail);
    await page.getByRole("button", { name: "Continue with email" }).click();

    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const email = await worker.waitForSentEmail((msg) => msg.text.includes("/signup/email#t="));
    const magicLink = extractMagicLink(email);
    expect(magicLink).toContain("/signup/email#t=");

    await page.goto(magicLink);
    await expect(page.getByRole("heading", { name: "Finish creating your account" })).toBeVisible();
    await page.getByRole("button", { name: "Create account", exact: true }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Add your first bag" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Add a bag" })).toHaveAttribute("href", "/add");
    await expect(page.getByText("Account ready", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add passkey" })).toBeVisible();

    const welcomeRes = await page.request.get("/welcome", { maxRedirects: 0 });
    expect(welcomeRes.status()).toBe(303);
    expect(welcomeRes.headers().location).toBe("/");

    const userRow = await worker.db
      .prepare("SELECT email, verified_at FROM users WHERE email = ?")
      .bind(newEmail)
      .first<{ email: string; verified_at: string | null }>();
    expect(userRow?.email).toBe(newEmail);
    expect(userRow?.verified_at).toBeTruthy();
  });

  test("completes step-up re-authentication and sends confirmation email via EMAIL binding", async ({
    page,
    worker,
    seedAuth,
    allowConsoleError,
  }) => {
    // Seed a session created 20 minutes ago (past the 15-minute recent sign-in window).
    const staleCreatedAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const { idHash } = await seedAuth({ createdAt: staleCreatedAt, method: "email" });

    // withRecentSignIn intentionally receives one 403 Forbidden challenge before opening ConfirmIdentity.
    allowConsoleError(/status of 403 \(Forbidden\)/);

    await page.goto("/settings/account");
    await page.getByRole("button", { name: "Change email" }).click();
    await page.getByLabel("New email").fill("new-owner@example.com");
    await page.getByRole("button", { name: "Send code" }).click();

    const dialog = page.getByRole("dialog", { name: "Confirm it’s you" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Email me a code" }).click();

    const stepUpEmail = await worker.waitForSentEmail((msg) => msg.subject.includes("Confirm it's you"));
    const stepUpCode = extractVerificationCode(stepUpEmail);

    await dialog.getByLabel(/Code sent to owner@example\.com/).fill(stepUpCode);
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(dialog).toBeHidden();

    // After step-up succeeds, requestEmailChange retries and sends a real EMAIL-binding message to the new address.
    const newAddressEmail = await worker.waitForSentEmail((msg) => msg.to.includes("new-owner@example.com"));
    expect(newAddressEmail.subject).toBe("Confirm your new Off Roast email");
    expect(extractVerificationCode(newAddressEmail)).toHaveLength(8);

    // Verify step-up rotated the stale session to a fresh session in D1.
    const oldSession = await worker.db
      .prepare("SELECT id_hash FROM sessions WHERE id_hash = ?")
      .bind(idHash)
      .first<{ id_hash: string }>();
    expect(oldSession).toBeNull();

    const refreshed = await worker.db
      .prepare("SELECT created_at FROM sessions WHERE user_id = 1 ORDER BY created_at DESC LIMIT 1")
      .first<{ created_at: string }>();
    expect(refreshed).not.toBeNull();
    expect(Date.parse(refreshed!.created_at)).toBeGreaterThan(Date.parse(staleCreatedAt));
  });
});
