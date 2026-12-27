import { expect, test } from "vitest";
import { newInvite } from "../scripts/invite.mjs";
import { hashInvite, resolveUserForEmail, signupMode } from "../src/lib/auth/users";
import { localD1 } from "./helpers/d1";

test("the SQL holds the hash the sign-up check looks for, never the code", async () => {
  const { code, sql } = newInvite({ note: "Sam's", uses: 2, days: 7 }, Date.parse("2026-12-22T00:00:00Z"));
  expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  expect(sql).toContain(`'${await hashInvite(code.toLowerCase())}', 'Sam''s', 2, '2026-12-29T00:00:00.000Z'`);
  expect(sql).not.toContain(code);
  expect(() => newInvite({ uses: 0 })).toThrow();
});

test("sign-ups close while changes are paused, however many accounts there are", async () => {
  const { db, dispose } = await localD1();
  const set = (key: string, value: string) =>
    db.prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (0, ?, ?)").bind(key, value).run();
  const verified = { email: "new@example.com", purpose: "signup" as const, inviteHash: null };
  await set("signup_mode", "open");
  expect(await signupMode(db)).toBe("open");
  await set("service_mode", "read_only");
  expect(await signupMode(db)).toBe("closed");
  expect(await resolveUserForEmail(db, verified)).toBeNull();
  await set("service_mode", "normal");
  await db
    .prepare(
      "INSERT INTO users (email, webauthn_user_id, created_at, verified_at) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) SELECT i || '@example.com', CAST(i AS BLOB), '', '' FROM n",
    )
    .run();
  expect(await signupMode(db)).toBe("open");
  expect((await resolveUserForEmail(db, verified))?.id).toBeGreaterThan(1);
  await dispose();
}, 60_000);
