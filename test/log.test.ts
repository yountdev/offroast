import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/lib/log-context";
import { requestEmailChange } from "../src/lib/auth/account";
import { sha256 } from "../src/lib/auth/crypto";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { setRestEnabled } from "../src/lib/db/rest";
import {
  errorFields,
  getLogContext,
  log,
  redactString,
  resolveRequestId,
  runLoggedJob,
  withLogContext,
  withRequestIdHeader,
} from "../src/lib/log";
import { notifyOperator } from "../src/lib/notify";
import { sendRestReminders } from "../src/lib/push/reminders";
import { bagCreate } from "../src/shared/schemas";
import { appConfig, backupConfig } from "./helpers/config";
import { localD1 } from "./helpers/d1";

const { handle } = vi.hoisted(() => ({ handle: vi.fn() }));
vi.mock("@astrojs/cloudflare/handler", () => ({ handle }));

import worker from "../src/worker";

const parseLine = (spy: ReturnType<typeof vi.spyOn>, index = 0) => {
  const raw = String(spy.mock.calls[index]?.[0]);
  expect(raw).not.toContain("\n");
  return JSON.parse(raw) as Record<string, unknown>;
};

describe("JSON logger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits single-line JSON with standard fields through console.log, console.warn, and console.error", () => {
    const infoSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    log.info("test.info", { count: 2, multiline: "line1\nline2" });
    log.warn("test.warn", { reason: "rate_limit" });
    log.error("test.error", { status: 502 });

    const info = parseLine(infoSpy);
    const warn = parseLine(warnSpy);
    const err = parseLine(errSpy);

    expect(info).toMatchObject({
      ts: expect.any(String),
      level: "info",
      event: "test.info",
      worker: "offroast",
      count: 2,
      multiline: "line1\nline2",
    });
    expect(warn).toMatchObject({ level: "warn", event: "test.warn", worker: "offroast", reason: "rate_limit" });
    expect(err).toMatchObject({ level: "error", event: "test.error", worker: "offroast", status: 502 });
  });

  it("normalizes standard Error, coded Error, and non-Error values without dropping details", () => {
    expect(errorFields(new TypeError("plain failure"))).toEqual({
      errorName: "TypeError",
      errorMessage: "plain failure",
    });

    expect(errorFields(Object.assign(new Error("rejected <user@example.com>"), { code: "E_550" }))).toEqual({
      errorName: "Error",
      errorCode: "E_550",
      errorMessage: "rejected <[address]>",
    });

    expect(errorFields("raw string failure")).toEqual({
      errorName: "UnknownError",
      errorMessage: "raw string failure",
    });

    expect(errorFields(null)).toEqual({ errorName: "UnknownError" });
  });

  it("extracts bounded errorCause chains with extraSecrets forwarding and guards against cycles", () => {
    const level4 = new Error("level 4 too deep");
    const level3 = new Error("level 3 secret=top_secret_val", { cause: level4 });
    const level2 = Object.assign(new TypeError("level 2 for alice@example.com", { cause: level3 }), {
      code: "E_L2",
    });
    const level1 = new Error("level 1", { cause: level2 });
    const root = new Error("root failure", { cause: level1 });

    expect(errorFields(root, ["top_secret_val"])).toEqual({
      errorName: "Error",
      errorMessage: "root failure",
      errorCause: {
        errorName: "Error",
        errorMessage: "level 1",
        errorCause: {
          errorName: "TypeError",
          errorCode: "E_L2",
          errorMessage: "level 2 for [address]",
          errorCause: {
            errorName: "Error",
            errorMessage: "level 3 secret=[redacted]",
          },
        },
      },
    });

    // Self-referential cycle stops without recursing.
    const selfCycle = new Error("self cycle");
    (selfCycle as { cause?: unknown }).cause = selfCycle;
    expect(errorFields(selfCycle)).toEqual({
      errorName: "Error",
      errorMessage: "self cycle",
    });

    // Mutual cycle stops when revisiting an ancestor.
    const a = new Error("cycle a");
    const b = new Error("cycle b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(errorFields(a)).toEqual({
      errorName: "Error",
      errorMessage: "cycle a",
      errorCause: {
        errorName: "Error",
        errorMessage: "cycle b",
      },
    });
  });

  it("enforces envelope precedence over caller fields while preserving explicit correlation IDs outside context", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    withLogContext({ worker: "offroast-backup", requestId: "req-real", jobId: "job-real" }, () => {
      log.error("real.event", {
        ts: "1999-01-01T00:00:00.000Z",
        level: "info",
        event: "spoofed.event",
        worker: "offroast",
        requestId: "req-spoof",
        jobId: "job-spoof",
        detail: "kept",
      });
    });

    const inContext = parseLine(errSpy, 0);
    expect(inContext).toMatchObject({
      level: "error",
      event: "real.event",
      worker: "offroast-backup",
      requestId: "req-real",
      jobId: "job-real",
      detail: "kept",
    });
    expect(inContext.ts).not.toBe("1999-01-01T00:00:00.000Z");

    // Outside withLogContext, explicit caller requestId/jobId still pass through.
    log.error("outside.context", {
      event: "spoofed",
      level: "info",
      worker: "spoofed",
      requestId: "req-caller",
      jobId: "job-caller",
    });

    const outside = parseLine(errSpy, 1);
    expect(outside).toMatchObject({
      level: "error",
      event: "outside.context",
      worker: "offroast",
      requestId: "req-caller",
      jobId: "job-caller",
    });
  });

  it("redacts emails, bearer and basic auth tokens, private keys, query strings, sensitive keys, and circular refs", () => {
    expect(
      redactString(
        "Failed for alice@example.com with Bearer secret_tok.123 at https://coffee.example.com/login?code=123&next=/",
      ),
    ).toBe("Failed for [address] with Bearer [redacted] at https://coffee.example.com/login?[redacted]");

    expect(redactString("Authorization: Basic dXNlcjpwYXNz and basic YWJjMTIzOmRlZjQ1Ng==")).toBe(
      "Authorization: Basic [redacted] and Basic [redacted]",
    );

    // Ordinary prose containing the word "Basic" remains readable.
    expect(redactString("Basic auth failed during Basic settings check for Basic sign-in")).toBe(
      "Basic auth failed during Basic settings check for Basic sign-in",
    );

    expect(redactString("-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG\n-----END PRIVATE KEY-----")).toBe("[redacted-key]");

    // Local dev sign-in links use a fragment (#t=...) rather than a query string, so they remain readable.
    expect(redactString("http://localhost:4321/login/email#t=abc123")).toBe(
      "http://localhost:4321/login/email#t=abc123",
    );

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const circular: Record<string, unknown> = { email: "bob@example.com", authorization: "Bearer topsecret" };
    circular.self = circular;

    log.error("redaction.check", {
      detail: "User bob@example.com called /api/v1/bags?token=xyz with Bearer my-token and Basic a2V5SWQ6c2VjcmV0",
      apiKey: "should-not-appear",
      "x-api-key": "x-key-secret",
      token: "tok-secret",
      access_token: "acc-secret",
      refresh_token: "ref-secret",
      authorizationToken: "b2-auth-secret",
      turnstile_token: "cf-turnstile-secret",
      key: "backups/2026-04-01.sql",
      nested: circular,
    });

    const raw = String(errSpy.mock.calls[0]?.[0]);
    expect(raw).not.toContain("bob@example.com");
    expect(raw).not.toContain("topsecret");
    expect(raw).not.toContain("my-token");
    expect(raw).not.toContain("a2V5SWQ6c2VjcmV0");
    expect(raw).not.toContain("token=xyz");
    expect(raw).not.toContain("should-not-appear");
    expect(raw).not.toContain("x-key-secret");
    expect(raw).not.toContain("tok-secret");
    expect(raw).not.toContain("acc-secret");
    expect(raw).not.toContain("ref-secret");
    expect(raw).not.toContain("b2-auth-secret");
    expect(raw).not.toContain("cf-turnstile-secret");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.apiKey).toBe("[redacted]");
    expect(parsed["x-api-key"]).toBe("[redacted]");
    expect(parsed.token).toBe("[redacted]");
    expect(parsed.access_token).toBe("[redacted]");
    expect(parsed.refresh_token).toBe("[redacted]");
    expect(parsed.authorizationToken).toBe("[redacted]");
    expect(parsed.turnstile_token).toBe("[redacted]");
    expect(parsed.key).toBe("backups/2026-04-01.sql");
    expect((parsed.nested as Record<string, unknown>).self).toBe("[circular]");
  });

  it("propagates requestId and jobId across concurrent async boundaries without cross-talk", async () => {
    const infoSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await Promise.all([
      withLogContext({ worker: "offroast", requestId: "req-alpha" }, async () => {
        await new Promise((r) => setTimeout(r, 15));
        expect(getLogContext().requestId).toBe("req-alpha");
        log.info("req.step", { step: "alpha" });
      }),
      withLogContext({ worker: "offroast-backup", jobId: "job-beta" }, async () => {
        await new Promise((r) => setTimeout(r, 5));
        expect(getLogContext().jobId).toBe("job-beta");
        log.info("job.step", { step: "beta" });
      }),
    ]);

    const entries = infoSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "req.step", worker: "offroast", requestId: "req-alpha", step: "alpha" }),
        expect.objectContaining({ event: "job.step", worker: "offroast-backup", jobId: "job-beta", step: "beta" }),
      ]),
    );
    const alpha = entries.find((e) => e.step === "alpha");
    const beta = entries.find((e) => e.step === "beta");
    expect(alpha?.jobId).toBeUndefined();
    expect(beta?.requestId).toBeUndefined();
  });

  it("resolves requestId from cf-ray, then X-Request-Id, then UUID, and handles immutable headers", () => {
    expect(
      resolveRequestId(
        new Request("https://coffee.example.com/", {
          headers: { "cf-ray": "91234abcd-SJC", "x-request-id": "client-1" },
        }),
      ),
    ).toBe("91234abcd-SJC");

    expect(
      resolveRequestId(
        new Request("https://coffee.example.com/", {
          headers: { "x-request-id": "client-req-42" },
        }),
      ),
    ).toBe("client-req-42");

    // Unsafe characters fall back to a generated UUID.
    const generated = resolveRequestId(
      new Request("https://coffee.example.com/", {
        headers: { "x-request-id": "bad header with spaces" },
      }),
    );
    expect(generated).toMatch(/^[0-9a-f-]{36}$/);

    const redirect = withRequestIdHeader(Response.redirect("https://coffee.example.com/login", 303), "req-redirect");
    expect(redirect.headers.get("X-Request-Id")).toBe("req-redirect");
  });

  it("runLoggedJob returns values on success and logs redacted errorFields with active jobId before rethrowing", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const ok = await runLoggedJob("job.failed", async () => "done", { fields: { cron: "0 * * * *" } });
    expect(ok).toBe("done");
    expect(errSpy).not.toHaveBeenCalled();

    const secret = "plain_secret_token_42";
    const boom = Object.assign(new Error(`upstream rejected ${secret} for owner@example.com`), { code: "E_UPSTREAM" });
    await expect(
      withLogContext({ worker: "offroast-backup", jobId: "job-42" }, () =>
        runLoggedJob(
          "job.failed",
          async () => {
            throw boom;
          },
          { fields: { cron: "15 * * * *" }, extraSecrets: [secret, undefined] },
        ),
      ),
    ).rejects.toBe(boom);

    expect(errSpy).toHaveBeenCalledOnce();
    const raw = String(errSpy.mock.calls[0]?.[0]);
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain("owner@example.com");
    expect(parseLine(errSpy)).toMatchObject({
      level: "error",
      event: "job.failed",
      worker: "offroast-backup",
      jobId: "job-42",
      cron: "15 * * * *",
      errorName: "Error",
      errorCode: "E_UPSTREAM",
      errorMessage: "upstream rejected [redacted] for [address]",
    });
  });
});

describe("worker X-Request-Id propagation", () => {
  beforeEach(() => {
    handle.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns X-Request-Id matching emitted server logs on worker.fetch", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    handle.mockRejectedValueOnce(new Error("boom"));

    const res = (await worker.fetch(
      new Request("https://coffee.example.com/all", { headers: { "x-request-id": "trace-xyz-9" } }) as never,
      { MAINTENANCE: "0" } as never,
      { waitUntil: () => {}, passThroughOnException: () => {} } as never,
    )) as Response;

    expect(res.status).toBe(500);
    expect(res.headers.get("X-Request-Id")).toBe("trace-xyz-9");
    expect(parseLine(errSpy)).toMatchObject({
      event: "server.error",
      worker: "offroast",
      requestId: "trace-xyz-9",
      method: "GET",
      path: "/all",
      errorName: "Error",
    });
  });
});

describe("restored diagnostic error fields", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1();
  }, 30_000);

  beforeEach(async () => {
    await d1.reset();
  });

  afterAll(async () => {
    await d1.dispose();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requestEmailChange logs errorName and redacted errorMessage even for standard Errors without .code", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn().mockRejectedValueOnce(new Error("SMTP rejected new-user@example.com"));
    const deliver = await requestEmailChange(
      {
        DB: d1.db,
        EMAIL: { send } as unknown as SendEmail,
        MAIL_FROM: "coffee@example.com",
        ORIGIN: "https://coffee.example.com",
      },
      {
        idHash: "sess-1",
        userId: OWNER_ID,
        timeZone: "America/Los_Angeles",
        method: "passkey",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      "new-user@example.com",
    );
    await deliver();

    expect(errSpy).toHaveBeenCalledOnce();
    const entry = parseLine(errSpy);
    expect(entry).toMatchObject({
      level: "error",
      event: "account.email_change_code_failed",
      worker: "offroast",
      errorName: "Error",
      errorMessage: "SMTP rejected [address]",
    });
    expect(JSON.stringify(entry)).not.toContain("new-user@example.com");
  });

  it("notifyOperator emits status and redacted error details without leaking Bark device key", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secretKey = "bark_live_super_secret_key_999";
    const barkUrl = `https://api.day.app/${secretKey}`;

    const badStatus = vi.fn(async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    await notifyOperator({ BARK_URL: barkUrl }, { title: "Alert", body: "Body" }, badStatus);

    const networkErr = vi.fn(async () =>
      Promise.reject(new TypeError(`network failure with ${secretKey}`)),
    ) as unknown as typeof fetch;
    await notifyOperator({ BARK_URL: barkUrl }, { title: "Alert", body: "Body" }, networkErr);

    expect(errSpy).toHaveBeenCalledTimes(2);
    expect(parseLine(errSpy, 0)).toMatchObject({
      level: "error",
      event: "notify.request_failed",
      status: 503,
    });
    const second = parseLine(errSpy, 1);
    expect(second).toMatchObject({
      level: "error",
      event: "notify.request_error",
      errorName: "TypeError",
      errorMessage: "network failure with [redacted]",
    });
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain(secretKey);
  });

  it("sendRestReminders emits userHash, environment, status, and APNs rejection reason", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(pkcs8).toString("base64")}\n-----END PRIVATE KEY-----`;
    const now = Date.UTC(2026, 3, 15, 16, 0, 0); // 9 AM PDT (America/Los_Angeles)
    const expiresAt = new Date(now + 86_400_000).toISOString();

    await d1.db.batch([
      d1.db.prepare("UPDATE users SET time_zone = 'America/Los_Angeles' WHERE id = ?").bind(OWNER_ID),
      d1.db
        .prepare(
          "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind) VALUES ('s1', ?, 'passkey', ?, ?, 'bearer')",
        )
        .bind(OWNER_ID, new Date(now).toISOString(), expiresAt),
      d1.db
        .prepare(
          "INSERT INTO devices (token, session_hash, environment, created_at, last_seen_at) VALUES ('tok1', 's1', 'sandbox', ?, ?)",
        )
        .bind(new Date(now).toISOString(), new Date(now).toISOString()),
    ]);
    await setRestEnabled(d1.db, OWNER_ID, true);
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        roaster: "Heart",
        name: "Stereo",
        roast_level: "light",
        roast_date: "2026-04-01",
        state: "sealed",
        rest_days: 14,
      }),
      "2026-04-15",
    );

    const fetcher = vi.fn(async () =>
      Response.json({ reason: "InvalidProviderToken" }, { status: 403 }),
    ) as unknown as typeof fetch;

    await sendRestReminders(
      d1.db,
      { key: pem, keyId: "KEY123", teamId: "TEAM123", topic: "app.offroast" },
      now,
      fetcher,
    );

    expect(errSpy).toHaveBeenCalledOnce();
    const expectedUserHash = (await sha256(String(OWNER_ID))).slice(0, 12);
    expect(parseLine(errSpy)).toMatchObject({
      level: "error",
      event: "reminders.apns_rejected",
      userHash: expectedUserHash,
      environment: "sandbox",
      status: 403,
      reason: "InvalidProviderToken",
    });
  });
});

describe("observability configuration and static console scan", () => {
  it("enables redactQueryString on both main and backup Workers", () => {
    expect(appConfig().observability).toMatchObject({ enabled: true, redactQueryString: true });
    expect(backupConfig().observability).toMatchObject({ enabled: true, redactQueryString: true });
  });

  it("has zero raw unstructured server console calls outside src/lib/log.ts", async () => {
    const repoRoot = join(import.meta.dirname, "..");
    const offenders: string[] = [];
    const allowedBrowserFiles = new Set(["src/demo/Demo.svelte", "src/pages/demo.astro", "src/lib/log.ts"]);

    async function walk(relDir: string) {
      const entries = await readdir(join(repoRoot, relDir), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === "node_modules" || entry.name === ".cloudflare") continue;
        const relPath = `${relDir}/${entry.name}`;
        if (entry.isDirectory()) {
          await walk(relPath);
        } else if (/\.(ts|mts|js|mjs|astro|svelte)$/.test(entry.name) && !allowedBrowserFiles.has(relPath)) {
          const text = await readFile(join(repoRoot, relPath), "utf8");
          if (/\bconsole\.(log|warn|error|info|debug)\b/.test(text)) {
            offenders.push(relPath);
          }
        }
      }
    }

    await walk("src");
    await walk("workers/backup");
    expect(offenders).toEqual([]);
  });
});
