import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateHybridIdentity } from "age-encryption";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createOffsiteRestoreFixture, type OffsiteRestoreFixture } from "./helpers/offsite-restore";

let fixture: OffsiteRestoreFixture;

beforeAll(async () => {
  fixture = await createOffsiteRestoreFixture();
}, 60_000);
afterAll(() => fixture.cleanup());

test("opens the newest removal list, and says when there's none or it's too old", async () => {
  const folder = await fixture.makeCopy("listed-removals");
  const without = join(fixture.dir, "without-list");
  const [testedWithout, openedWithout] = await Promise.all([
    fixture.run(["test", folder]),
    fixture.run(["open", folder, without]),
  ]);
  expect(testedWithout).toMatchObject({
    status: 0,
    text: expect.stringContaining("WARNING: there's no removal list"),
  });
  expect(openedWithout.status).toBe(0);
  expect(existsSync(join(without, "removals.json"))).toBe(false);

  // A minute before the copy is enough to be too old.
  await fixture.addList(folder, "2027-01-10");
  const old = await fixture.run(["test", folder]);
  expect(old).toMatchObject({
    status: 1,
    text: expect.stringContaining("before the copy, which is from 2027-01-10T07:31:00.000Z"),
  });
  expect(old.text).toContain("go on without a list");

  await fixture.addList(folder, "2027-01-20");
  const out = join(fixture.dir, "with-list");
  const opened = await fixture.run(["open", folder, out]);
  expect(opened).toMatchObject({
    status: 0,
    text: expect.stringContaining("Removal list from 2027-01-20: 0 removed, 0 waiting"),
  });
  expect(opened.text).not.toContain("WARNING");
  expect(JSON.parse(readFileSync(join(out, "removals.json"), "utf8")).made).toContain("2027-01-20");
}, 30_000);

test("refuses a copy that doesn't say when it was made, if there's a list to compare", async () => {
  const folder = await fixture.makeCopy("undated", { made: "" });
  await fixture.addList(folder, "2027-01-20");
  expect(await fixture.run(["test", folder])).toMatchObject({
    status: 1,
    text: expect.stringContaining("doesn't say when"),
  });
}, 30_000);

test("a removal list that can't be read stops it before anything is unpacked", async () => {
  const base = await fixture.makeCopy("bad-removals");
  const cases = {
    json: (folder: string) => fixture.addList(folder, "2027-01-20", "{"),
    damaged: async (folder: string) => writeFileSync(join(folder, "2027-01-20.removals.json.age"), "x"),
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, write]) => {
      const folder = join(fixture.dir, `bad-removals-${name}`);
      cpSync(base, folder, { recursive: true });
      await write(folder);
      const out = join(fixture.dir, `bad-${name}`);
      expect(await fixture.run(["open", folder, out])).toMatchObject({
        status: 1,
        text: expect.stringContaining("can't be used"),
      });
      expect(readdirSync(out)).toEqual([]);
    }),
  );
}, 30_000);

test("refuses damaged, incomplete and unfinished copies, and the wrong key", async () => {
  const good = await fixture.makeCopy("source");
  const change = (name: string, edit: (folder: string) => void) => {
    const folder = join(fixture.dir, name);
    cpSync(good, folder, { recursive: true });
    edit(folder);
    return fixture.run(["test", folder]);
  };
  const wrongKey = await generateHybridIdentity();
  const [damaged, incomplete, unfinished, wrong, missingKey] = await Promise.all([
    change("damaged", (f) => writeFileSync(join(f, "photos-001.tar.age"), "x")),
    change("incomplete", (f) => rmSync(join(f, "db.sql.gz.age"))),
    change("unfinished", (f) => rmSync(join(f, "manifest.json.age"))),
    fixture.run(["test", good], `${wrongKey}\n`),
    fixture.run(["test", good], "no key here\n"),
  ]);
  expect(damaged).toMatchObject({ status: 1, text: expect.stringContaining("missing or damaged") });
  expect(incomplete).toMatchObject({ status: 1, text: expect.stringContaining("missing or damaged") });
  expect(unfinished).toMatchObject({ status: 1, text: expect.stringContaining("wasn't finished") });
  expect(wrong.status).not.toBe(0);
  expect(missingKey).toMatchObject({ status: 1, text: expect.stringContaining("No private key") });
}, 30_000);

test("never touches files that were there first, even if they appear during the prompt", async () => {
  const folder = await fixture.makeCopy("first");
  await Promise.all(
    ["dump.sql", "photos", "removals.json"].map(async (made) => {
      const out = join(fixture.dir, `late-${made}`);
      const child = spawn(fixture.script, ["open", folder, out], { env: fixture.environment() });
      let text = "";
      child.stderr.on("data", (data) => (text += data));
      await once(child.stdout, "data");
      if (made === "photos") mkdirSync(join(out, made));
      const file = join(out, made === "photos" ? "photos/mine" : made);
      writeFileSync(file, "mine");
      child.stdin.end(`${fixture.identity}\n`);
      expect((await once(child, "close"))[0]).toBe(1);
      expect(text).toContain("already has");
      expect(readFileSync(file, "utf8")).toBe("mine");
      expect(readdirSync(out)).toEqual([made]);
    }),
  );
}, 30_000);

test("refuses links, even broken ones, before and after the prompt", async () => {
  const folder = await fixture.makeCopy("links");
  await Promise.all(
    ["dump.sql", "photos", "removals.json"].map(async (made) => {
      const target = join(fixture.dir, `target-${made}`);
      const early = join(fixture.dir, `link-early-${made}`);
      mkdirSync(early);
      symlinkSync(target, join(early, made));

      const late = join(fixture.dir, `link-late-${made}`);
      const [earlyResult, lateStatus] = await Promise.all([
        fixture.run(["open", folder, early], ""),
        (async () => {
          const child = spawn(fixture.script, ["open", folder, late], { env: fixture.environment() });
          await once(child.stdout, "data");
          symlinkSync(target, join(late, made));
          child.stdin.end(`${fixture.identity}\n`);
          return (await once(child, "close"))[0];
        })(),
      ]);
      expect(earlyResult).toMatchObject({ status: 1, text: expect.stringContaining("already has") });
      expect(lateStatus).toBe(1);
      for (const out of [early, late]) expect(readdirSync(out)).toEqual([made]);
      expect(existsSync(target)).toBe(false);
    }),
  );
}, 30_000);
