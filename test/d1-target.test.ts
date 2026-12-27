import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { DATABASE_ID } from "../cloudflare.config";

// `cf d1` commands act on the remote database unless given --local, and take its ID rather than a binding.
const workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
const scripts: Record<string, string> = JSON.parse(readFileSync("package.json", "utf8")).scripts;

test("the deploy names the production database once, and every D1 command uses it", () => {
  expect(workflow.match(/D1_DATABASE_ID: (\S+)/g)).toEqual([`D1_DATABASE_ID: ${DATABASE_ID}`]);
  const commands = workflow.match(/cf d1 .*/g) ?? [];
  expect(commands.length).toBeGreaterThanOrEqual(3);
  for (const command of commands) expect(command).toMatch(/^cf d1 [a-z -]+ "\$D1_DATABASE_ID"/);
});

test("scripts only touch the local database", () => {
  const d1 = Object.values(scripts).filter((script) => script.includes("cf d1"));
  expect(d1).not.toEqual([]);
  for (const script of d1) expect(script).toMatch(/ --local\b/);
});
