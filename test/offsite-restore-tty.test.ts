import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createOffsiteRestoreFixture, type OffsiteRestoreFixture } from "./helpers/offsite-restore";

let fixture: OffsiteRestoreFixture;

beforeAll(async () => {
  fixture = await createOffsiteRestoreFixture();
}, 60_000);
afterAll(() => fixture.cleanup());

test("in a terminal, takes a pasted key file and leaves nothing for the shell", async () => {
  const folder = await fixture.makeCopy("pasted");
  const secret = fixture.identity.slice(0, 30);
  const key = fixture.keyFile();
  const outputs = await Promise.all(
    [key, `${fixture.identity}\n`, `${key}echo leftover\nmore\n`].map((text) => fixture.paste(["test", folder], text)),
  );
  for (const out of outputs) {
    expect(out).toContain("PASSED");
    expect(out).toContain("EXIT 0");
    expect(out).toContain("LEFT[]");
    expect(out).not.toContain(secret);
    expect(out).toMatch(/(^|\s)icanon/);
    expect(out).not.toMatch(/-echo\b/);
  }
}, 60_000);

test("in a terminal, stopping or failing leaves nothing for the shell either", async () => {
  const [good, broken] = await Promise.all([fixture.makeCopy("stopped"), fixture.makeCopy("failed")]);
  rmSync(join(broken, "db.sql.gz.age"));
  const [stopped, failed] = await Promise.all([
    fixture.paste(["test", good], `# public key: ${fixture.recipient}\nanother line\n`, "early"),
    fixture.paste(["test", broken], `${fixture.keyFile()}${fixture.identity}\n`),
  ]);
  expect(stopped).toContain("LEFT[]");
  expect(stopped).not.toMatch(/-echo\b/);
  expect(failed).toContain("EXIT 1");
  expect(failed).toContain("LEFT[]");
  expect(failed).not.toContain(fixture.identity.slice(0, 30));
}, 60_000);

test("stopping partway leaves no members' data behind, and the terminal still works", async () => {
  const folder = await fixture.makeCopy("partway");
  await fixture.addList(folder, "2027-01-20");
  const stops = ["once", "twice", "close", "quit"] as const;
  const modes = ["test", "open"] as const;
  const cases = stops.flatMap((stop) => modes.map((mode) => ({ stop, mode })));
  await Promise.all(
    cases.map(async ({ stop, mode }) => {
      const tmpDir = join(fixture.dir, `tmp-partway-${stop}-${mode}`);
      mkdirSync(tmpDir);
      const out = join(fixture.dir, `partway-${stop}`);
      const text = await fixture.paste(
        mode === "test" ? [mode, folder] : [mode, folder, out],
        fixture.keyFile(),
        stop,
        {
          tmpDir,
          outDir: mode === "open" ? out : undefined,
        },
      );
      expect(readdirSync(tmpDir)).toEqual([]);
      if (mode === "open") expect(readdirSync(out)).toEqual([]);
      // Quitting also ends the shell the test runs it from.
      if (stop === "close" || stop === "quit") return;
      expect(text).toContain("EXIT 130");
      expect(text).toMatch(/(^|\s)icanon/);
      expect(text).not.toMatch(/-echo\b/);
    }),
  );
}, 60_000);
