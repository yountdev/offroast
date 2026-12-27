import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { Encrypter, generateHybridIdentity, identityToRecipient } from "age-encryption";
import { afterAll, beforeAll, expect, test } from "vitest";
import { tarWriter } from "../workers/backup/tar";

const SCRIPT = resolve("scripts/restore/offsite.sh");
let dir: string;
let identity: string;
let recipient: string;

const encrypt = async (data: Uint8Array | string) => {
  const age = new Encrypter();
  age.addRecipient(recipient);
  return age.encrypt(typeof data === "string" ? new TextEncoder().encode(data) : data);
};

/** A copy as the backup Worker makes it. */
async function makeCopy(
  name: string,
  {
    photos = 2,
    missing = 0,
    sql: extra = "",
    made = "2027-01-10T07:31:00.000Z",
    files = { "images/bags/1.webp": "one", "users/2/images/bags/2.webp": "two" } as Record<string, string>,
  } = {},
) {
  const folder = join(dir, name);
  mkdirSync(folder);
  const sql = `PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE bags (id INTEGER, image_key TEXT);\nINSERT INTO bags VALUES(1,'images/bags/1.webp');\nINSERT INTO bags VALUES(2,'users/2/images/bags/2.webp');\n${extra}`;
  const all = { ...files, "ledger/purged/ab": "2026-12-30" };
  const archive = tarWriter(Object.values(all).map((text) => text.length));
  for (const [key, text] of Object.entries(all)) archive.add(key, new TextEncoder().encode(text));
  const saved = {
    "db.sql.gz.age": await encrypt(gzipSync(sql)),
    "photos-001.tar.age": await encrypt(archive.finish()),
  };
  const list = Object.entries(saved).map(([file, data]) => ({
    name: file,
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  }));
  for (const [file, data] of Object.entries(saved)) writeFileSync(join(folder, file), data);
  writeFileSync(
    join(folder, "manifest.json.age"),
    await encrypt(
      JSON.stringify({ version: 1, dump: "daily/x", saved: made, tables: 1, photos, missing, purged: 1, files: list }),
    ),
  );
  return folder;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "offsite-restore-"));
  identity = await generateHybridIdentity();
  recipient = await identityToRecipient(identity);
  // Stands in for the age tool, which CI doesn't have.
  mkdirSync(join(dir, "bin"));
  writeFileSync(
    join(dir, "bin", "age"),
    `#!${process.execPath}
const { readFileSync, writeFileSync, writeSync } = require("node:fs");
import(${JSON.stringify(import.meta.resolve("age-encryption"))}).then(async ({ Decrypter }) => {
  const age = new Decrypter();
  age.addIdentity(readFileSync(0, "utf8").trim());
  const data = await age.decrypt(readFileSync(process.argv.at(-1)));
  if (process.env.HOLD && process.argv.at(-1).includes("photos-")) {
    writeFileSync(process.env.HOLD, "");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  for (let sent = 0; sent < data.length; ) sent += writeSync(1, data, sent);
}).catch((error) => { console.error(error.message); process.exit(1); });
`,
  );
  // macOS ignores TMPDIR here, so leftovers would be hard to find.
  mkdirSync(join(dir, "tmp"));
  writeFileSync(join(dir, "bin", "mktemp"), `#!/bin/sh\nexec /usr/bin/mktemp -d "${join(dir, "tmp")}/XXXXXX"\n`);
  for (const tool of ["age", "mktemp"]) chmodSync(join(dir, "bin", tool), 0o755);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const environment = () => ({ ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` });
const run = (args: string[], input = `${identity}\n`) => {
  const { status, stdout, stderr } = spawnSync(SCRIPT, args, { input, encoding: "utf8", env: environment() });
  return { status, text: stdout + stderr };
};
const keyFile = () => `# created: 2026-12-23T00:00:00Z\n# public key: ${recipient}\n${identity}\n`;

test("opens a good copy, and testing one leaves nothing behind", async () => {
  const folder = await makeCopy("good");
  expect(run(["test", folder])).toMatchObject({
    status: 0,
    text: expect.stringContaining("PASSED: daily/x has 1 tables and 2 bags, with 2 photos, 0 missing."),
  });
  // A path with /ledger/ in it once made the count wrong.
  const out = join(dir, "ledger", "out");
  expect(run(["open", folder, out]).status).toBe(0);
  expect(readFileSync(join(out, "photos/users/2/images/bags/2.webp"), "utf8")).toBe("two");
  expect(readFileSync(join(out, "photos/ledger/purged/ab"), "utf8")).toBe("2026-12-30");
  expect(readFileSync(join(out, "dump.sql"), "utf8")).toContain("PRAGMA");
  expect(run(["open", folder, out])).toMatchObject({ status: 1, text: expect.stringContaining("already has") });
}, 30_000);

const addList = async (folder: string, day: string, text?: string) =>
  writeFileSync(
    join(folder, `${day}.removals.json.age`),
    await encrypt(
      text ??
        JSON.stringify({
          version: 1,
          made: `${day.slice(-10)}T07:30:00.000Z`,
          accounts: { "2026-12-01": 2 },
          removed: [],
          waiting: [],
        }),
    ),
  );

test("opens the newest removal list, and says when there's none or it's too old", async () => {
  const folder = await makeCopy("listed-removals");
  expect(run(["test", folder])).toMatchObject({
    status: 0,
    text: expect.stringContaining("WARNING: there's no removal list"),
  });
  const without = join(dir, "without-list");
  expect(run(["open", folder, without]).status).toBe(0);
  expect(existsSync(join(without, "removals.json"))).toBe(false);

  // A minute before the copy is enough to be too old.
  await addList(folder, "2027-01-10");
  const old = run(["test", folder]);
  expect(old).toMatchObject({
    status: 1,
    text: expect.stringContaining("before the copy, which is from 2027-01-10T07:31:00.000Z"),
  });
  expect(old.text).toContain("go on without a list");

  await addList(folder, "2027-01-20");
  const out = join(dir, "with-list");
  const opened = run(["open", folder, out]);
  expect(opened).toMatchObject({
    status: 0,
    text: expect.stringContaining("Removal list from 2027-01-20: 0 removed, 0 waiting"),
  });
  expect(opened.text).not.toContain("WARNING");
  expect(JSON.parse(readFileSync(join(out, "removals.json"), "utf8")).made).toContain("2027-01-20");
}, 30_000);

test("accepts the folder in a downloaded file's name, or the folder itself, but not two copies", async () => {
  const good = await makeCopy("names");
  const rename = (name: string, to: (file: string) => string) => {
    const folder = join(dir, name);
    for (const file of readdirSync(good)) {
      mkdirSync(join(folder, to(file), ".."), { recursive: true });
      cpSync(join(good, file), join(folder, to(file)));
    }
    return folder;
  };
  const prefixed = rename("prefixed", (file) => `2027-01-10_${file}`);
  await addList(prefixed, "zz_2027-01-20");
  await addList(prefixed, "removals_2027-01-21");
  const nested = rename("nested", (file) => `2027-01-10/${file}`);
  mkdirSync(join(nested, "removals"));
  await addList(join(nested, "removals"), "2027-01-21");
  for (const folder of [prefixed, nested])
    expect(run(["test", folder])).toMatchObject({ status: 0, text: expect.stringContaining("PASSED") });
  expect(run(["test", prefixed]).text).toContain("Removal list from 2027-01-21");

  // A second download of the same file.
  const again = rename("again", (file) => file.replace(/\.age$/, " (1).age"));
  await addList(again, "2027-01-20");
  writeFileSync(
    join(again, "2027-01-22.removals.json (1).age"),
    await encrypt(
      JSON.stringify({ version: 1, made: "2027-01-22T07:30:00.000Z", accounts: {}, removed: [], waiting: [] }),
    ),
  );
  expect(run(["test", again])).toMatchObject({
    status: 0,
    text: expect.stringContaining("Removal list from 2027-01-22"),
  });

  cpSync(join(good, "manifest.json.age"), join(prefixed, "2027-02-10_manifest.json.age"));
  expect(run(["test", prefixed])).toMatchObject({
    status: 1,
    text: expect.stringContaining("more than one manifest.json.age"),
  });
}, 60_000);

test("finds a relative folder even with CDPATH set", async () => {
  await makeCopy("relative");
  const { status } = spawnSync(SCRIPT, ["test", "relative"], {
    cwd: dir,
    input: `${identity}\n`,
    env: { ...environment(), CDPATH: `${tmpdir()}:${dir}` },
  });
  expect(status).toBe(0);
}, 30_000);

test("refuses a copy that doesn't say when it was made, if there's a list to compare", async () => {
  const folder = await makeCopy("undated", { made: "" });
  await addList(folder, "2027-01-20");
  expect(run(["test", folder])).toMatchObject({ status: 1, text: expect.stringContaining("doesn't say when") });
}, 30_000);

test("a removal list that can't be read stops it before anything is unpacked", async () => {
  const folder = await makeCopy("bad-removals");
  for (const [name, write] of Object.entries({
    json: () => addList(folder, "2027-01-20", "{"),
    damaged: async () => writeFileSync(join(folder, "2027-01-20.removals.json.age"), "x"),
  })) {
    await write();
    const out = join(dir, `bad-${name}`);
    expect(run(["open", folder, out])).toMatchObject({ status: 1, text: expect.stringContaining("can't be used") });
    expect(readdirSync(out)).toEqual([]);
  }
}, 30_000);

test("accepts missing photos the copy lists, and other files under ledger", async () => {
  const files = { "images/bags/1.webp": "one", "ledger/other/x": "?" };
  expect(run(["test", await makeCopy("listed", { photos: 2, missing: 1, files })]).status).toBe(0);
}, 30_000);

test("says the files are usable when the photo count is off", async () => {
  const folder = await makeCopy("count", { photos: 3 });
  const opened = run(["open", folder, join(dir, "count-out")]);
  expect(opened).toMatchObject({ status: 1, text: expect.stringContaining("can be used") });
  expect(existsSync(join(dir, "count-out", "photos/images/bags/1.webp"))).toBe(true);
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
  for (const [i, [message, options]] of Object.entries(problems).entries()) {
    expect(run(["test", await makeCopy(`problem-${i}`, options)])).toMatchObject({
      status: 1,
      text: expect.stringContaining(message),
    });
  }
}, 30_000);

test("refuses damaged, incomplete and unfinished copies, and the wrong key", async () => {
  const good = await makeCopy("source");
  const change = (name: string, edit: (folder: string) => void) => {
    const folder = join(dir, name);
    cpSync(good, folder, { recursive: true });
    edit(folder);
    return run(["test", folder]);
  };
  expect(change("damaged", (f) => writeFileSync(join(f, "photos-001.tar.age"), "x"))).toMatchObject({
    status: 1,
    text: expect.stringContaining("missing or damaged"),
  });
  expect(change("incomplete", (f) => rmSync(join(f, "db.sql.gz.age")))).toMatchObject({
    status: 1,
    text: expect.stringContaining("missing or damaged"),
  });
  expect(change("unfinished", (f) => rmSync(join(f, "manifest.json.age")))).toMatchObject({
    status: 1,
    text: expect.stringContaining("wasn't finished"),
  });
  expect(run(["test", good], `${await generateHybridIdentity()}\n`).status).not.toBe(0);
  expect(run(["test", good], "no key here\n")).toMatchObject({
    status: 1,
    text: expect.stringContaining("No private key"),
  });
}, 30_000);

type Stop = "" | "early" | "once" | "twice" | "close" | "quit";
/**
 * Pastes into a real terminal, then reads the next line the way a shell would. No `stty` there, since changing modes
 * can drop input. `stop` interrupts right after the paste ("early"), or once the database is unpacked.
 */
const paste = (args: string[], text: string, stop: Stop = "") => {
  const harness = `
import os, pty, select, sys, time
text, stop, hold = sys.stdin.buffer.read(), sys.argv[1], os.environ["HOLD"]
if stop in ("", "early"): del os.environ["HOLD"]
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-c", '"$0" "$@"; echo "EXIT $?"; stty -a | grep -oE -- "-?(echo|icanon)( |;|$)" | tr -d "\\n"; echo; IFS= read -r -t 1 LEFT; echo "LEFT[$LEFT]"', *sys.argv[2:]])
out, sent, stopped, end = b"", False, False, time.time() + 25
while time.time() < end:
    if select.select([fd], [], [], 0.05)[0]:
        try: chunk = os.read(fd, 65536)
        except OSError: break
        if not chunk: break
        out += chunk
    if not sent and b"Paste" in out:
        sent = True
        time.sleep(0.2)
        while text:
            text = text[os.write(fd, text[:256]):]
        if stop == "early":
            time.sleep(0.2)
            os.write(fd, b"\x03")
    if stop in ("once", "twice", "close", "quit") and not stopped and os.path.exists(hold):
        stopped = True
        if stop == "close":
            os.close(fd)
            time.sleep(2)
            break
        os.write(fd, b"\x1c" if stop == "quit" else b"\x03")
        if stop == "twice":
            time.sleep(0.1)
            os.write(fd, b"\x03")
        if stop == "quit":
            time.sleep(2)
            break
sys.stdout.buffer.write(out)
`;
  const HOLD = join(dir, "hold");
  rmSync(HOLD, { force: true });
  const { stdout, stderr } = spawnSync("python3", ["-c", harness, stop, SCRIPT, ...args], {
    input: text,
    encoding: "utf8",
    env: { ...environment(), HOLD },
  });
  if (!["", "early"].includes(stop)) expect(existsSync(HOLD)).toBe(true);
  return stdout + stderr;
};

test("never touches files that were there first, even if they appear during the prompt", async () => {
  const folder = await makeCopy("first");
  for (const made of ["dump.sql", "photos", "removals.json"]) {
    const out = join(dir, `late-${made}`);
    const child = spawn(SCRIPT, ["open", folder, out], { env: environment() });
    let text = "";
    child.stderr.on("data", (data) => (text += data));
    await once(child.stdout, "data");
    if (made === "photos") mkdirSync(join(out, made));
    const file = join(out, made === "photos" ? "photos/mine" : made);
    writeFileSync(file, "mine");
    child.stdin.end(`${identity}\n`);
    expect((await once(child, "close"))[0]).toBe(1);
    expect(text).toContain("already has");
    expect(readFileSync(file, "utf8")).toBe("mine");
    expect(readdirSync(out)).toEqual([made]);
  }
}, 30_000);

test("refuses links, even broken ones, before and after the prompt", async () => {
  const folder = await makeCopy("links");
  for (const made of ["dump.sql", "photos", "removals.json"]) {
    const target = join(dir, `target-${made}`);
    const early = join(dir, `link-early-${made}`);
    mkdirSync(early);
    symlinkSync(target, join(early, made));
    expect(run(["open", folder, early], "")).toMatchObject({ status: 1, text: expect.stringContaining("already has") });

    const late = join(dir, `link-late-${made}`);
    const child = spawn(SCRIPT, ["open", folder, late], { env: environment() });
    await once(child.stdout, "data");
    symlinkSync(target, join(late, made));
    child.stdin.end(`${identity}\n`);
    expect((await once(child, "close"))[0]).toBe(1);
    for (const out of [early, late]) expect(readdirSync(out)).toEqual([made]);
    expect(existsSync(target)).toBe(false);
  }
}, 30_000);

test("in a terminal, takes a pasted key file and leaves nothing for the shell", async () => {
  const folder = await makeCopy("pasted");
  const secret = identity.slice(0, 30);
  for (const text of [keyFile(), `${identity}\n`, `${keyFile()}echo leftover\nmore\n`]) {
    const out = paste(["test", folder], text);
    expect(out).toContain("PASSED");
    expect(out).toContain("EXIT 0");
    expect(out).toContain("LEFT[]");
    expect(out).not.toContain(secret);
    expect(out).toMatch(/(^|\s)icanon/);
    expect(out).not.toMatch(/-echo\b/);
  }
}, 60_000);

test("in a terminal, stopping or failing leaves nothing for the shell either", async () => {
  const good = await makeCopy("stopped");
  const stopped = paste(["test", good], `# public key: ${recipient}\nanother line\n`, "early");
  expect(stopped).toContain("LEFT[]");
  expect(stopped).not.toMatch(/-echo\b/);
  rmSync(join(good, "db.sql.gz.age"));
  const failed = paste(["test", good], `${keyFile()}${identity}\n`);
  expect(failed).toContain("EXIT 1");
  expect(failed).toContain("LEFT[]");
  expect(failed).not.toContain(identity.slice(0, 30));
}, 60_000);

test("stopping partway leaves no members' data behind, and the terminal still works", async () => {
  const folder = await makeCopy("partway");
  await addList(folder, "2027-01-20");
  for (const stop of ["once", "twice", "close", "quit"] as const) {
    for (const mode of ["test", "open"]) {
      const out = join(dir, `partway-${stop}`);
      const text = paste(mode === "test" ? [mode, folder] : [mode, folder, out], keyFile(), stop);
      expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      if (mode === "open") expect(readdirSync(out)).toEqual([]);
      // Quitting also ends the shell the test runs it from.
      if (stop === "close" || stop === "quit") continue;
      expect(text).toContain("EXIT 130");
      expect(text).toMatch(/(^|\s)icanon/);
      expect(text).not.toMatch(/-echo\b/);
    }
  }
}, 60_000);
