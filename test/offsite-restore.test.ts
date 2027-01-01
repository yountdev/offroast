import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createOffsiteRestoreFixture, type OffsiteRestoreFixture } from "./helpers/offsite-restore";

let fixture: OffsiteRestoreFixture;

beforeAll(async () => {
  fixture = await createOffsiteRestoreFixture();
}, 60_000);
afterAll(() => fixture.cleanup());

test("opens a good copy, and testing one leaves nothing behind", async () => {
  const folder = await fixture.makeCopy("good");
  // A path with /ledger/ in it once made the count wrong.
  const out = join(fixture.dir, "ledger", "out");
  const [tested, opened] = await Promise.all([fixture.run(["test", folder]), fixture.run(["open", folder, out])]);
  expect(tested).toMatchObject({
    status: 0,
    text: expect.stringContaining("PASSED: daily/x has 1 tables and 2 bags, with 2 photos, 0 missing."),
  });
  expect(opened.status).toBe(0);
  expect(readFileSync(join(out, "photos/users/2/images/bags/2.webp"), "utf8")).toBe("two");
  expect(readFileSync(join(out, "photos/ledger/purged/ab"), "utf8")).toBe("2026-12-30");
  expect(readFileSync(join(out, "dump.sql"), "utf8")).toContain("PRAGMA");
  expect(await fixture.run(["open", folder, out])).toMatchObject({
    status: 1,
    text: expect.stringContaining("already has"),
  });
}, 30_000);

test("accepts the folder in a downloaded file's name, or the folder itself, but not two copies", async () => {
  const good = await fixture.makeCopy("names");
  const rename = (name: string, to: (file: string) => string) => {
    const folder = join(fixture.dir, name);
    for (const file of readdirSync(good)) {
      mkdirSync(join(folder, to(file), ".."), { recursive: true });
      cpSync(join(good, file), join(folder, to(file)));
    }
    return folder;
  };
  const prefixed = rename("prefixed", (file) => `2027-01-10_${file}`);
  const nested = rename("nested", (file) => `2027-01-10/${file}`);
  mkdirSync(join(nested, "removals"));
  // A second download of the same file.
  const again = rename("again", (file) => file.replace(/\.age$/, " (1).age"));

  await Promise.all([
    fixture.addList(prefixed, "zz_2027-01-20"),
    fixture.addList(prefixed, "removals_2027-01-21"),
    fixture.addList(join(nested, "removals"), "2027-01-21"),
    fixture.addList(again, "2027-01-20"),
    fixture
      .encrypt(JSON.stringify({ version: 1, made: "2027-01-22T07:30:00.000Z", accounts: {}, removed: [], waiting: [] }))
      .then((data) => writeFileSync(join(again, "2027-01-22.removals.json (1).age"), data)),
  ]);

  const [prefixedResult, nestedResult, againResult] = await Promise.all([
    fixture.run(["test", prefixed]),
    fixture.run(["test", nested]),
    fixture.run(["test", again]),
  ]);

  expect(prefixedResult).toMatchObject({ status: 0, text: expect.stringContaining("PASSED") });
  expect(prefixedResult.text).toContain("Removal list from 2027-01-21");
  expect(nestedResult).toMatchObject({ status: 0, text: expect.stringContaining("PASSED") });
  expect(againResult).toMatchObject({
    status: 0,
    text: expect.stringContaining("Removal list from 2027-01-22"),
  });

  cpSync(join(good, "manifest.json.age"), join(prefixed, "2027-02-10_manifest.json.age"));
  expect(await fixture.run(["test", prefixed])).toMatchObject({
    status: 1,
    text: expect.stringContaining("more than one manifest.json.age"),
  });
}, 60_000);

test("finds a relative folder even with CDPATH set", async () => {
  await fixture.makeCopy("relative");
  const { status } = await fixture.run(["test", "relative"], `${fixture.identity}\n`, {
    cwd: fixture.dir,
    env: { CDPATH: `${tmpdir()}:${fixture.dir}` },
  });
  expect(status).toBe(0);
}, 30_000);

test("accepts missing photos the copy lists, and other files under ledger", async () => {
  const files = { "images/bags/1.webp": "one", "ledger/other/x": "?" };
  expect((await fixture.run(["test", await fixture.makeCopy("listed", { photos: 2, missing: 1, files })])).status).toBe(
    0,
  );
}, 30_000);

test("says the files are usable when the photo count is off", async () => {
  const folder = await fixture.makeCopy("count", { photos: 3 });
  const opened = await fixture.run(["open", folder, join(fixture.dir, "count-out")]);
  expect(opened).toMatchObject({ status: 1, text: expect.stringContaining("can be used") });
  expect(existsSync(join(fixture.dir, "count-out", "photos/images/bags/1.webp"))).toBe(true);
}, 30_000);

test("fails when the database or its photos have a problem", async () => {
  const problems = {
    "The database is damaged": {
      sql: "CREATE TABLE c (n INTEGER CHECK (n > 0));\nPRAGMA ignore_check_constraints=ON;\nINSERT INTO c VALUES(-1);\n",
    },
    "broken links between tables": {
      sql: "CREATE TABLE p (id INTEGER PRIMARY KEY);\nCREATE TABLE c (p INTEGER REFERENCES p(id));\nINSERT INTO c VALUES(7);\n",
    },
    "1 used by bags are missing, 0 expected": {
      files: { "images/bags/1.webp": "one", "images/bags/other.webp": "two" },
    },
  };
  await Promise.all(
    Object.entries(problems).map(async ([message, options], i) => {
      expect(await fixture.run(["test", await fixture.makeCopy(`problem-${i}`, options)])).toMatchObject({
        status: 1,
        text: expect.stringContaining(message),
      });
    }),
  );
}, 30_000);
