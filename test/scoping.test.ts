import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const DATA =
  "roasters|origins|sellers|tags|subscriptions|orders|bags|freezes|bag_notes|bag_tags|settings|notifications_sent|deleted_bags|deleted_notes|tombstones|passkeys";
const TOUCHES = new RegExp(`\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(?:${DATA}|\\$\\{\\w[^}]*\\})(?=\\s|$|\\)|")`);

/** Queries that are scoped by something other than their own user_id, or cross users on purpose. */
const ALLOWED = [
  /IN \(\$\{ids\}\)/, // ids comes from bagWhere, which always starts with the user
  /\$\{where(?:\.sql)?\}/, // built by bagWhere or bagFilter
  /\$\{inBags\}/, // selects from the same bagFilter
  /^SELECT o\.id, s\.name AS seller/, // ORDER_SELECT, scoped where it's used
  /^\(SELECT max\(id\) FROM (?:bags|orders)\)$/, // the row this batch just inserted
  /^EXISTS \(SELECT 1 FROM bag_tags x/, // a clause inside bagWhere
  /^DELETE FROM tombstones WHERE deleted_at < \?$/, // nightly prune, for everyone
  /^(?:SELECT id, image_key|DELETE) FROM deleted_bags WHERE (?:deleted_at <|id IN)/, // nightly purge, for everyone
  /^UPDATE passkeys SET counter = \?/, // the passkey that just signed in
  /^SELECT COALESCE\(max\(id\), 0\) \+ 1 AS id FROM \$\{table\}$/, // the next free id, which all users share
  /^\(SELECT CASE WHEN EXISTS \(SELECT 1 FROM \$\{table\} WHERE id = \?\) THEN NULL/, // whether an id is free, which all users share
];

test("every query on user data names its user", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (f) => /\.(ts|astro|svelte)$/.test(f) && !f.startsWith("demo/"),
  );
  const queries = files.flatMap((file) =>
    [...readFileSync(`src/${file}`, "utf8").matchAll(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)]
      .map(([text]) => text.slice(1, -1).trim())
      .filter((sql) => /\b(?:SELECT|UPDATE|INSERT|DELETE)\b/.test(sql) && TOUCHES.test(sql))
      .map((sql) => ({ file, sql })),
  );
  expect(queries.length).toBeGreaterThan(70);
  const unscoped = queries.filter(({ sql }) => !sql.includes("user_id") && !ALLOWED.some((rule) => rule.test(sql)));
  expect(unscoped).toEqual([]);
});
