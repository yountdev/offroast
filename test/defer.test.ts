import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/lib/log-context";
import { deferLogged } from "../src/lib/defer";
import { withLogContext } from "../src/lib/log";

const parseLine = (spy: ReturnType<typeof vi.spyOn>, index = 0) =>
  JSON.parse(String(spy.mock.calls[index]?.[0])) as Record<string, unknown>;

describe("deferLogged", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes resolved work through defer without logging errors on success", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const scheduled: Promise<unknown>[] = [];

    deferLogged(
      (p) => void scheduled.push(p),
      "background.failed",
      async () => "ok",
    );

    expect(scheduled).toHaveLength(1);
    await expect(scheduled[0]).resolves.toBe("ok");
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("catches rejected promises, logs structured error fields with active requestId/worker, and resolves to null", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const scheduled: Promise<unknown>[] = [];

    withLogContext({ worker: "offroast", requestId: "req-defer-1" }, () => {
      deferLogged(
        (p) => void scheduled.push(p),
        "background.rejected",
        async () => {
          await Promise.resolve();
          throw Object.assign(new Error("failed for user@example.com at https://roaster.example/p?token=secret"), {
            code: "D1_ERROR",
          });
        },
        { bagId: 42 },
      );
    });

    expect(scheduled).toHaveLength(1);
    await expect(scheduled[0]).resolves.toBeNull();
    expect(errSpy).toHaveBeenCalledOnce();
    const entry = parseLine(errSpy);
    expect(entry).toMatchObject({
      level: "error",
      event: "background.rejected",
      worker: "offroast",
      requestId: "req-defer-1",
      bagId: 42,
      errorName: "Error",
      errorCode: "D1_ERROR",
      errorMessage: "failed for [address] at https://roaster.example/p?[redacted]",
    });
    expect(JSON.stringify(entry)).not.toContain("user@example.com");
    expect(JSON.stringify(entry)).not.toContain("token=secret");
  });

  it("catches synchronous throws from work() without letting them escape", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const scheduled: Promise<unknown>[] = [];

    expect(() =>
      deferLogged(
        (p) => void scheduled.push(p),
        "background.sync_throw",
        () => {
          throw new TypeError("sync boom");
        },
        { source: "unit" },
      ),
    ).not.toThrow();

    expect(scheduled).toHaveLength(1);
    await expect(scheduled[0]).resolves.toBeNull();
    expect(errSpy).toHaveBeenCalledOnce();
    expect(parseLine(errSpy)).toMatchObject({
      level: "error",
      event: "background.sync_throw",
      source: "unit",
      errorName: "TypeError",
      errorMessage: "sync boom",
    });
  });

  it("catches synchronous throws from defer() itself and logs the error", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() =>
      deferLogged(
        () => {
          throw new Error("waitUntil unavailable");
        },
        "background.defer_throw",
        async () => "ok",
        { bagId: 7 },
      ),
    ).not.toThrow();

    expect(errSpy).toHaveBeenCalledOnce();
    expect(parseLine(errSpy)).toMatchObject({
      level: "error",
      event: "background.defer_throw",
      bagId: 7,
      errorName: "Error",
      errorMessage: "waitUntil unavailable",
    });
  });
});
