import { createHash, randomBytes } from "node:crypto";
import { test as base, expect, type BrowserContext, type CDPSession, type Page } from "playwright/test";
import { SESSION_COOKIE } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";
import { addDays, HOME_TIME_ZONE, todayIn } from "../../src/shared/dates";
import { startLocalWorker, type CapturedEmail, type LocalWorker } from "./miniflare";

export function todayIso(): string {
  return todayIn(HOME_TIME_ZONE);
}

export function daysAgoIso(days: number): string {
  return addDays(todayIso(), -days);
}

export function isoTimestampDaysAgo(days: number, time = "00:00:00.000Z"): string {
  return `${daysAgoIso(days)}T${time}`;
}

export function extractMagicLink(email: CapturedEmail): string {
  const match = email.text.match(/https?:\/\/[^\s]+(?:\/login\/email|\/signup\/email)[^\s]*/);
  if (!match) {
    throw new Error(`No magic link found in email "${email.subject}":\n${email.text}`);
  }
  return match[0];
}

export function extractVerificationCode(email: CapturedEmail): string {
  const match = email.text.match(/(?:^|\n)([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8})(?:\n|$)/);
  if (!match) {
    throw new Error(`No 8-character verification code found in email "${email.subject}":\n${email.text}`);
  }
  return match[1];
}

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

declare function reportCspViolation(violation: CspViolation): Promise<void>;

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
    allowConsoleError: (pattern: RegExp) => void;
    _allowedConsoleErrors: RegExp[];
  },
  {
    worker: LocalWorker;
  }
>({
  worker: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object destructuring pattern for fixtures.
    async ({}, use, workerInfo) => {
      const worker = await startLocalWorker(workerInfo.parallelIndex);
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

  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object destructuring pattern for fixtures.
  _allowedConsoleErrors: async ({}, use) => {
    await use([]);
  },

  allowConsoleError: async ({ _allowedConsoleErrors }, use) => {
    await use((pattern: RegExp) => {
      _allowedConsoleErrors.push(pattern);
    });
  },

  page: async ({ page, _allowedConsoleErrors }, use) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const missingCsp: string[] = [];

    const cspViolations: CspViolation[] = [];
    await page.exposeFunction("reportCspViolation", (violation: CspViolation) => {
      cspViolations.push(violation);
    });
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        void reportCspViolation({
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
        const text = msg.text();
        const matchIndex = _allowedConsoleErrors.findIndex((pattern) => pattern.test(text));
        if (matchIndex >= 0) {
          _allowedConsoleErrors.splice(matchIndex, 1);
        } else {
          consoleErrors.push(text);
        }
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
