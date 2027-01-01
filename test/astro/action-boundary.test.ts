import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ActionError, getActionContext } from "astro:actions";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isSafeAction } from "../../src/actions/boundary";
import { hashUserId, SERVER_ERROR_MESSAGE } from "../../src/lib/server-error";
import { makeActionContext, makeApiContext, makeSession, makeStaleSession } from "../helpers/action-context";
import { cloudflareWorkers, type LocalD1, startD1Workers } from "./d1-container";

vi.mock("cloudflare:workers", async () => (await import("./d1-container")).cloudflareWorkers);

import { server } from "../../src/actions";

const ACTION_API_CONTEXT_SYMBOL = Symbol.for("astro.actionAPIContext");

type SafeActionResult = { data?: unknown; error?: ActionError };
type CallableAstroAction = (input?: unknown) => Promise<SafeActionResult>;

async function invokeRealAction(
  action: unknown,
  input: unknown,
  options: Parameters<typeof makeActionContext>[0] & { requestId?: string } = {},
) {
  const { ctx } = makeActionContext(options);
  if (options.requestId) ctx.locals.requestId = options.requestId;
  Reflect.set(ctx as object, ACTION_API_CONTEXT_SYMBOL, true);
  const result = await (action as CallableAstroAction).call(ctx, input);
  // The handler already ran. Use a fresh context so Astro doesn't try to dispatch the form again.
  const { serializeActionResult } = getActionContext(makeApiContext().ctx);
  const serialized = serializeActionResult(result as never);
  return { result, serialized };
}

function collectActions(tree: Record<string, unknown>, prefix = ""): Array<{ name: string; action: unknown }> {
  const out: Array<{ name: string; action: unknown }> = [];
  for (const [key, value] of Object.entries(tree)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "function") {
      out.push({ name, action: value });
    } else if (value && typeof value === "object") {
      out.push(...collectActions(value as Record<string, unknown>, name));
    }
  }
  return out;
}

let d1: LocalD1;

beforeAll(async () => {
  d1 = await startD1Workers();
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  cloudflareWorkers.env.DB = d1.db;
  cloudflareWorkers.env.BACKUPS = d1.bucket;
  cloudflareWorkers.env.EMAIL = { send: async () => {} } as unknown as SendEmail;
  cloudflareWorkers.env.RP_ID = "coffee.example.com";
  cloudflareWorkers.env.ORIGIN = "https://coffee.example.com";
  cloudflareWorkers.env.SIGN_IN_LIMITER = { limit: async () => ({ success: true }) };
  cloudflareWorkers.env.EMAIL_LIMITER = { limit: async () => ({ success: true }) };
  cloudflareWorkers.env.VERIFY_LIMITER = { limit: async () => ({ success: true }) };
  await d1.reset();
});

describe("action error boundary structural coverage", () => {
  it("wraps every exported action in src/actions/index.ts with defineSafeAction", () => {
    const exported = collectActions(server);
    expect(exported.length).toBeGreaterThanOrEqual(69);
    for (const { name, action } of exported) {
      expect(isSafeAction(action), `${name} must use defineSafeAction`).toBe(true);
    }
  });

  it("never calls Astro defineAction directly outside src/actions/boundary.ts", () => {
    const dir = join(process.cwd(), "src/actions");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "boundary.ts");
    for (const file of files) {
      const content = readFileSync(join(dir, file), "utf8");
      expect(content, `${file} must not call defineAction directly`).not.toMatch(/\bdefineAction\s*\(/);
    }
  });
});

describe("real Astro Actions runtime error boundary", () => {
  it("logs server.error and returns sanitized 500 JSON for RPC actions on unexpected failures", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secretMessage = "D1_ERROR: SQLITE_CORRUPT for member-secret@example.com";
    cloudflareWorkers.env.DB = {
      prepare: () => {
        throw new TypeError(secretMessage);
      },
      batch: () => {
        throw new TypeError(secretMessage);
      },
    } as unknown as D1Database;

    const cases: Array<{ name: string; action: unknown; input: unknown; url: string; userId: number | null }> = [
      {
        name: "bags.deleted",
        action: server.bags.deleted,
        input: undefined,
        url: "https://coffee.example.com/_actions/bags.deleted/",
        userId: 987654,
      },
      {
        name: "account.exportSummary",
        action: server.account.exportSummary,
        input: undefined,
        url: "https://coffee.example.com/_actions/account.exportSummary/",
        userId: 987654,
      },
      {
        name: "account.endSession",
        action: server.account.endSession,
        input: { id: "sess-1" },
        url: "https://coffee.example.com/_actions/account.endSession/",
        userId: 987654,
      },
      {
        name: "auth.signInOptions",
        action: server.auth.signInOptions,
        input: undefined,
        url: "https://coffee.example.com/_actions/auth.signInOptions/",
        userId: null,
      },
    ];

    try {
      for (const tc of cases) {
        errSpy.mockClear();
        const requestId = `req-${tc.name}`;
        const { result, serialized } = await invokeRealAction(tc.action, tc.input, {
          url: tc.url,
          method: "POST",
          requestId,
          session: tc.userId === null ? null : makeSession({ userId: tc.userId }),
        });

        expect(result.data, tc.name).toBeUndefined();
        expect(result.error, tc.name).toBeInstanceOf(ActionError);
        expect(result.error?.code, tc.name).toBe("INTERNAL_SERVER_ERROR");
        expect(result.error?.status, tc.name).toBe(500);
        expect(result.error?.message, tc.name).toBe(SERVER_ERROR_MESSAGE);

        expect(serialized.type, tc.name).toBe("error");
        expect(serialized.status, tc.name).toBe(500);
        if (serialized.type === "error") {
          const payload = JSON.parse(serialized.body) as Record<string, unknown>;
          expect(payload, tc.name).toEqual({
            type: "AstroActionError",
            code: "INTERNAL_SERVER_ERROR",
            status: 500,
            message: SERVER_ERROR_MESSAGE,
          });
          expect(serialized.body, tc.name).not.toContain("SQLITE_CORRUPT");
          expect(serialized.body, tc.name).not.toContain("member-secret@example.com");
        }

        expect(errSpy, tc.name).toHaveBeenCalledTimes(1);
        const rawLine = String(errSpy.mock.calls[0]?.[0]);
        const entry = JSON.parse(rawLine) as Record<string, unknown>;
        expect(entry, tc.name).toMatchObject({
          level: "error",
          event: "server.error",
          requestId,
          referenceId: expect.stringMatching(/^OR-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/),
          userHash: await hashUserId(tc.userId),
          method: "POST",
          path: new URL(tc.url).pathname,
          errorName: "TypeError",
        });
        expect(rawLine, tc.name).not.toContain("SQLITE_CORRUPT");
        expect(rawLine, tc.name).not.toContain("member-secret@example.com");
        if (tc.userId !== null) expect(rawLine, tc.name).not.toContain(String(tc.userId));
      }
    } finally {
      errSpy.mockRestore();
    }
  });

  it("logs server.error and sanitizes INTERNAL_SERVER_ERROR payloads for form actions", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secretMessage = "R2_INTERNAL: bucket auth failed";
    cloudflareWorkers.env.RP_ID = "localhost";
    cloudflareWorkers.env.ORIGIN = "http://localhost:4321";
    cloudflareWorkers.env.DB = {
      prepare: () => {
        throw new Error(secretMessage);
      },
      batch: () => {
        throw new Error(secretMessage);
      },
    } as unknown as D1Database;

    const emailForm = new FormData();
    emailForm.set("email", "visitor@example.com");

    const formCases = [
      {
        name: "auth.requestEmailLink",
        action: server.auth.requestEmailLink,
        input: emailForm,
        url: "https://coffee.example.com/login?_action=auth.requestEmailLink",
        session: null,
      },
      {
        name: "auth.signOut",
        action: server.auth.signOut,
        input: new FormData(),
        url: "https://coffee.example.com/settings/account?_action=auth.signOut",
        session: makeSession({ userId: 42 }),
      },
      {
        name: "auth.signOutEverywhere",
        action: server.auth.signOutEverywhere,
        input: new FormData(),
        url: "https://coffee.example.com/settings/account?_action=auth.signOutEverywhere",
        session: makeSession({ userId: 42 }),
      },
      {
        name: "account.keep",
        action: server.account.keep,
        input: new FormData(),
        url: "https://coffee.example.com/closing?_action=account.keep",
        session: makeSession({ userId: 42 }),
      },
    ];

    try {
      for (const tc of formCases) {
        errSpy.mockClear();
        const { result, serialized } = await invokeRealAction(tc.action, tc.input, {
          url: tc.url,
          method: "POST",
          requestId: `form-${tc.name}`,
          session: tc.session,
        });

        expect(result.data, tc.name).toBeUndefined();
        expect(result.error, tc.name).toBeInstanceOf(ActionError);
        expect(result.error?.code, tc.name).toBe("INTERNAL_SERVER_ERROR");
        expect(result.error?.message, tc.name).toBe(SERVER_ERROR_MESSAGE);
        expect(result.error?.message, tc.name).not.toContain("R2_INTERNAL");

        expect(serialized.type, tc.name).toBe("error");
        expect(serialized.status, tc.name).toBe(500);
        if (serialized.type === "error") {
          expect(serialized.body, tc.name).not.toContain("R2_INTERNAL");
        }

        expect(errSpy, tc.name).toHaveBeenCalledTimes(1);
        const entry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
        expect(entry, tc.name).toMatchObject({
          level: "error",
          event: "server.error",
          requestId: `form-${tc.name}`,
          referenceId: expect.stringMatching(/^OR-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/),
          userHash: await hashUserId(tc.session?.userId),
          method: "POST",
          path: new URL(tc.url).pathname,
          errorName: "Error",
        });
      }
    } finally {
      errSpy.mockRestore();
    }
  });

  it("passes ActionError through unchanged without emitting server.error logs", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { result: stale } = await invokeRealAction(server.account.checkRecent, undefined, {
        session: makeStaleSession(),
      });
      expect(stale.error).toBeInstanceOf(ActionError);
      expect(stale.error?.code).toBe("FORBIDDEN");
      expect(stale.error?.message).toBe("Confirm it's you first.");

      const { result: missing } = await invokeRealAction(server.account.endSession, { id: "does-not-exist" });
      expect(missing.error).toBeInstanceOf(ActionError);
      expect(missing.error?.code).toBe("NOT_FOUND");
      expect(missing.error?.message).toBe("That device is already signed out.");

      cloudflareWorkers.env.SIGN_IN_LIMITER = { limit: async () => ({ success: false }) };
      const { result: limited } = await invokeRealAction(server.auth.signInOptions, undefined, { session: null });
      expect(limited.error).toBeInstanceOf(ActionError);
      expect(limited.error?.code).toBe("TOO_MANY_REQUESTS");

      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it("maps DbError and raw D1 trigger limit errors via asDbError() without emitting server.error logs", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { result: notFoundResult } = await invokeRealAction(server.bags.get, { id: 999_999 });
      expect(notFoundResult.error).toBeInstanceOf(ActionError);
      expect(notFoundResult.error?.code).toBe("NOT_FOUND");
      expect(notFoundResult.error?.message).toBe("Bag not found.");

      cloudflareWorkers.env.DB = {
        prepare: () => ({
          bind: () => ({
            run: async () => {
              throw new Error("D1_ERROR: limit reached: 500 bags: SQLITE_CONSTRAINT");
            },
            first: async () => {
              throw new Error("D1_ERROR: limit reached: 500 bags: SQLITE_CONSTRAINT");
            },
          }),
        }),
      } as unknown as D1Database;

      const { result: limitResult } = await invokeRealAction(server.account.setTimeZone, {
        timeZone: "America/New_York",
      });
      expect(limitResult.error).toBeInstanceOf(ActionError);
      expect(limitResult.error?.code).toBe("CONFLICT");
      expect(limitResult.error?.message).toBe("You've reached the limit of 500 bags.");

      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it("preserves sendConfirmCode email failure handling while sanitizing other unexpected throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. Specialized email-send failure -> confirm_code_email_failed + SERVICE_UNAVAILABLE (no server.error)
      cloudflareWorkers.env.EMAIL = {
        send: async () => {
          throw Object.assign(new Error("smtp timeout"), { code: "SMTP_TIMEOUT" });
        },
      } as unknown as SendEmail;

      const { result: emailFail } = await invokeRealAction(server.auth.sendConfirmCode, undefined, {
        url: "https://coffee.example.com/_actions/auth.sendConfirmCode/",
      });
      expect(emailFail.error).toBeInstanceOf(ActionError);
      expect(emailFail.error?.code).toBe("SERVICE_UNAVAILABLE");
      expect(emailFail.error?.message).toBe("The code couldn't be sent. Try again in a minute.");
      const emailLogs = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(emailLogs).toHaveLength(1);
      expect(emailLogs[0]?.event).toBe("confirm_code_email_failed");

      // 2. Unexpected failure outside emailConfirmCode (e.g. accountOverview D1 crash) -> server.error + sanitized 500
      errSpy.mockClear();
      cloudflareWorkers.env.DB = {
        prepare: () => {
          throw new Error("D1_OUTAGE: users table locked");
        },
        batch: () => {
          throw new Error("D1_OUTAGE: users table locked");
        },
      } as unknown as D1Database;

      const { result: dbFail } = await invokeRealAction(server.auth.sendConfirmCode, undefined, {
        url: "https://coffee.example.com/_actions/auth.sendConfirmCode/",
        requestId: "req-confirm-db-fail",
      });
      expect(dbFail.error).toBeInstanceOf(ActionError);
      expect(dbFail.error?.code).toBe("INTERNAL_SERVER_ERROR");
      expect(dbFail.error?.message).toBe(SERVER_ERROR_MESSAGE);
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(errSpy.mock.calls[0]?.[0]))).toMatchObject({
        event: "server.error",
        requestId: "req-confirm-db-fail",
        path: "/_actions/auth.sendConfirmCode/",
        errorName: "Error",
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});
