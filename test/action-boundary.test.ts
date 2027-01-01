import { describe, expect, it, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";
import { badRequest } from "../src/lib/db/errors";
import { registerLogContextStore, withLogContext } from "../src/lib/log";
import { hashUserId, SERVER_ERROR_MESSAGE } from "../src/lib/server-error";
import { callAction, makeActionContext, makeSession, MockActionError } from "./helpers/action-context";

vi.mock("astro:actions", async () => {
  const { mockAstroActions } = await import("./helpers/action-context");
  return mockAstroActions();
});

import { defineSafeAction, isSafeAction } from "../src/actions/boundary";

registerLogContextStore(new AsyncLocalStorage());

describe("defineSafeAction error boundary unit behavior", () => {
  it("tracks wrapped actions with isSafeAction and rejects non-wrapped values", () => {
    const wrapped = defineSafeAction({ handler: async () => ({ ok: true }) });
    expect(isSafeAction(wrapped)).toBe(true);
    expect(isSafeAction(null)).toBe(false);
    expect(isSafeAction(undefined)).toBe(false);
    expect(isSafeAction({})).toBe(false);
    expect(isSafeAction(() => {})).toBe(false);
  });

  it("logs UnknownError and sanitizes non-Error throws and synchronous throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const nonErrorAction = defineSafeAction({
      handler: () => {
        throw "raw secret string";
      },
    });
    const syncErrorAction = defineSafeAction({
      handler: () => {
        throw new RangeError("internal bounds details");
      },
    });

    try {
      const { ctx } = makeActionContext({
        url: "https://coffee.example.com/_actions/test.sync",
        headers: { "x-request-id": "hdr-req-123" },
        session: makeSession({ userId: 77 }),
      });

      const err1 = await callAction(nonErrorAction, undefined, ctx).catch((e) => e);
      expect(err1).toBeInstanceOf(MockActionError);
      expect(err1).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: SERVER_ERROR_MESSAGE });

      const err2 = await callAction(syncErrorAction, undefined, ctx).catch((e) => e);
      expect(err2).toBeInstanceOf(MockActionError);
      expect(err2).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: SERVER_ERROR_MESSAGE });

      expect(errSpy).toHaveBeenCalledTimes(2);
      const entry1 = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      const entry2 = JSON.parse(String(errSpy.mock.calls[1]?.[0])) as Record<string, unknown>;

      expect(entry1).toMatchObject({
        event: "server.error",
        requestId: "hdr-req-123",
        userHash: await hashUserId(77),
        method: "POST",
        path: "/_actions/test.sync",
        errorName: "UnknownError",
      });
      expect(String(errSpy.mock.calls[0]?.[0])).not.toContain("raw secret string");

      expect(entry2).toMatchObject({
        event: "server.error",
        requestId: "hdr-req-123",
        userHash: await hashUserId(77),
        method: "POST",
        path: "/_actions/test.sync",
        errorName: "RangeError",
      });
      expect(String(errSpy.mock.calls[1]?.[0])).not.toContain("internal bounds details");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("prefers ctx.locals.requestId and falls back cleanly when request/url are absent", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = defineSafeAction({
      handler: async () => {
        throw new Error("boom");
      },
    });

    try {
      await withLogContext({ requestId: "als-req-456" }, async () => {
        const partialCtx = {
          request: { url: "not a valid url", method: "POST" },
          url: { pathname: "/fallback-path" },
          locals: { session: null },
        } as never;

        const err = await callAction(failing, undefined, partialCtx).catch((e) => e);
        expect(err).toBeInstanceOf(MockActionError);
        expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: SERVER_ERROR_MESSAGE });
      });

      const entry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        event: "server.error",
        requestId: "als-req-456",
        userHash: "anon",
        method: "POST",
        path: "/fallback-path",
        errorName: "Error",
      });
    } finally {
      errSpy.mockRestore();
    }
  });

  it("passes ActionError and DbError through without logging server.error", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const actionErrHandler = defineSafeAction({
      handler: async () => {
        throw new MockActionError({ code: "FORBIDDEN", message: "Denied" });
      },
    });
    const dbErrHandler = defineSafeAction({
      handler: async () => {
        throw badRequest("Invalid coffee weight.");
      },
    });

    try {
      const { ctx } = makeActionContext();
      await expect(callAction(actionErrHandler, undefined, ctx)).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: "Denied",
      });
      await expect(callAction(dbErrHandler, undefined, ctx)).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: "Invalid coffee weight.",
      });
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });
});
