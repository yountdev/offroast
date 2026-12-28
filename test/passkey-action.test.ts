import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({ RP_ID: "coffee.example.com" }) as { RP_ID: string; DB: D1Database });
vi.mock("cloudflare:workers", () => ({ env, waitUntil: vi.fn() }));
vi.mock("astro:actions", () => ({ defineAction: (action: object) => action, ActionError: class extends Error {} }));

import { server } from "../src/actions";

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
  await d1.db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'b@example.com', X'0102', '', '')",
    )
    .run();
}, 60_000);
afterAll(() => d1?.dispose());

test("the rename details are always the signed-in account's", async () => {
  const { handler } = server.auth.passkeyAccount as unknown as {
    handler: (input: unknown, ctx: unknown) => Promise<{ rpId: string; userId: string; name: string }>;
  };
  const as = (userId: number, input?: unknown) => handler(input, { locals: { session: { userId } } });
  const [owner, other] = [await as(OWNER_ID), await as(2)];
  expect(owner).toMatchObject({ rpId: "coffee.example.com", userId: Buffer.from("owner").toString("base64url") });
  expect(other).toMatchObject({ rpId: "coffee.example.com", userId: Buffer.from([1, 2]).toString("base64url") });
  expect(other.name).not.toBe(owner.name);
  expect(await as(2, { userId: OWNER_ID })).toEqual(other);
});
