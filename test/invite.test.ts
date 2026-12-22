import { expect, test } from "vitest";
import { newInvite } from "../scripts/invite.mjs";
import { hashInvite } from "../src/lib/auth/users";

test("the SQL holds the hash the sign-up check looks for, never the code", async () => {
  const { code, sql } = newInvite({ note: "Sam's", uses: 2, days: 7 }, Date.parse("2026-12-22T00:00:00Z"));
  expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  expect(sql).toContain(`'${await hashInvite(code.toLowerCase())}', 'Sam''s', 2, '2026-12-29T00:00:00.000Z'`);
  expect(sql).not.toContain(code);
  expect(() => newInvite({ uses: 0 })).toThrow();
});
