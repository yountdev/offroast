import { createHash, randomBytes } from "node:crypto";
import { test as base, expect, type BrowserContext, type CDPSession, type Page } from "playwright/test";
import { SESSION_COOKIE } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";
import { startLocalWorker, type LocalWorker } from "./miniflare";

export interface SeedSessionOptions {
  userId?: number;
  method?: "passkey" | "email";
  createdAt?: string;
}

export interface VirtualAuthenticator {
  cdp: CDPSession;
  authenticatorId: string;
  dispose: () => Promise<void>;
}

interface CspViolation {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
}

export async function seedSession(
  db: D1Database,
  context: BrowserContext,
  origin: string,
  options: SeedSessionOptions = {},
): Promise<{ token: string; idHash: string; userId: number }> {
  const userId = options.userId ?? OWNER_ID;
  const method = options.method ?? "passkey";
  const now = Date.now();
  const createdAt = options.createdAt ?? new Date(now).toISOString();
  const expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
  const token = randomBytes(32).toString("base64url");
  const idHash = createHash("sha256").update(token).digest("base64url");

  await db
    .prepare(
      "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, ?, ?, ?, 'cookie', 'Chromium E2E')",
    )
    .bind(idHash, userId, method, createdAt, expiresAt)
    .run();

  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: token,
      url: origin.replace(/^http:/, "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ]);

  return { token, idHash, userId };
}

export async function attachVirtualAuthenticator(page: Page): Promise<VirtualAuthenticator> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  return {
    cdp,
    authenticatorId,
    dispose: async () => {
      await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => {});
      await cdp.send("WebAuthn.disable").catch(() => {});
      await cdp.detach().catch(() => {});
    },
  };
}

export const test = base.extend<
  {
    seedAuth: (options?: SeedSessionOptions) => Promise<{ token: string; idHash: string; userId: number }>;
  },
  {
    worker: LocalWorker;
  }
>({
  worker: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object destructuring pattern for fixtures.
    async ({}, use) => {
      const worker = await startLocalWorker();
      try {
        await use(worker);
      } finally {
        await worker.dispose();
      }
    },
    { scope: "worker" },
  ],

  baseURL: async ({ worker }, use) => {
    await use(worker.url);
  },

  context: async ({ context, worker }, use) => {
    await worker.reset();
    await use(context);
  },

  page: async ({ page }, use) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const missingCsp: string[] = [];

    await page.addInitScript(() => {
      const violations: CspViolation[] = [];
      (globalThis as Record<string, unknown>).__cspViolations = violations;
      document.addEventListener("securitypolicyviolation", (event) => {
        violations.push({
          violatedDirective: event.violatedDirective,
          effectiveDirective: event.effectiveDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
          lineNumber: event.lineNumber,
        });
      });
    });

    page.on("pageerror", (error) => {
      pageErrors.push(error.stack || error.message);
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    page.on("response", (response) => {
      if (
        response.request().resourceType() === "document" &&
        response.status() >= 200 &&
        response.status() < 300 &&
        response.url().startsWith("http://localhost:")
      ) {
        const contentType = response.headers()["content-type"] ?? "";
        if (contentType.includes("text/html") && !response.headers()["content-security-policy"]) {
          missingCsp.push(`${response.status()} ${response.url()}`);
        }
      }
    });

    await use(page);

    const cspViolations = await page
      .evaluate(() => {
        const list = (globalThis as Record<string, unknown>).__cspViolations;
        return Array.isArray(list) ? (list as CspViolation[]) : [];
      })
      .catch(() => [] as CspViolation[]);

    expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `Console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(cspViolations, `CSP violations:\n${JSON.stringify(cspViolations, null, 2)}`).toEqual([]);
    expect(missingCsp, `HTML document responses missing CSP header:\n${missingCsp.join("\n")}`).toEqual([]);
  },

  seedAuth: async ({ worker, context }, use) => {
    await use((options) => seedSession(worker.db, context, worker.url, options));
  },
});

export { expect };
