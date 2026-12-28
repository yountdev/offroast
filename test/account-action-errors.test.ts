import { describe, expect, it, vi } from "vitest";

const { prepare } = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock("cloudflare:workers", () => ({
  env: { DB: { prepare } },
  waitUntil: vi.fn(),
}));
vi.mock("astro:actions", () => ({
  defineAction: (action: object) => action,
  ActionError: class ActionError extends Error {
    code: string;
    constructor({ code, message }: { code: string; message?: string }) {
      super(message);
      this.code = code;
    }
  },
}));

import { account } from "../src/actions/account";

type Handler<I, O> = { handler: (input: I, ctx: unknown) => Promise<O> };

describe("account action error normalization", () => {
  it("normalizes raw D1 limit errors through asDbError() into ActionError(CONFLICT)", async () => {
    prepare.mockReturnValue({
      bind: () => ({
        run: async () => {
          throw new Error("D1_ERROR: limit reached: 500 bags: SQLITE_CONSTRAINT");
        },
        first: async () => {
          throw new Error("D1_ERROR: limit reached: 500 bags: SQLITE_CONSTRAINT");
        },
      }),
    });

    const { handler } = account.setTimeZone as unknown as Handler<{ timeZone: string }, { timeZone: string }>;
    const err = await handler({ timeZone: "America/New_York" }, { locals: { session: { userId: 1 } } }).catch((e) => e);

    expect(err).toMatchObject({
      code: "CONFLICT",
      message: "You've reached the limit of 500 bags.",
    });
  });
});
