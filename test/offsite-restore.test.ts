import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
async function makeCopy(name: string, { photos = 2, missing = 0, files = { "images/bags/1.webp": "one", "users/2/images/bags/2.webp": "two" } as Record<string, string> } = {}) {
  const folder = join(dir, name);
  mkdirSync(folder);
  const sql = `PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE bags (id INTEGER, image_key TEXT);\nINSERT INTO bags VALUES(1,'images/bags/1.webp');\nINSERT INTO bags VALUES(2,'users/2/images/bags/2.webp');\n`;
  const all = { ...files, "ledger/purged/ab": "2026-12-30" };
  const archive = tarWriter(Object.values(all).map((text) => text.length));
  for (const [key, text] of Object.entries(all)) archive.add(key, new TextEncoder().encode(text));
  const saved = { "db.sql.gz.age": await encrypt(gzipSync(sql)), "photos-001.tar.age": await encrypt(archive.finish()) };
  const list = Object.entries(saved).map(([file, data]) => ({ name: file, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") }));
  for (const [file, data] of Object.entries(saved)) writeFileSync(join(folder, file), data);
  writeFileSync(join(folder, "manifest.json.age"), await encrypt(JSON.stringify({ version: 1, dump: "daily/x", tables: 1, photos, missing, purged: 1, files: list })));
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
const { readFileSync, writeSync } = require("node:fs");
import(${JSON.stringify(import.meta.resolve("age-encryption"))}).then(async ({ Decrypter }) => {
  const age = new Decrypter();
  age.addIdentity(readFileSync(0, "utf8").trim());
  const data = await age.decrypt(readFileSync(process.argv.at(-1)));
  for (let sent = 0; sent < data.length; ) sent += writeSync(1, data, sent);
}).catch((error) => { console.error(error.message); process.exit(1); });
`,
  );
  chmodSync(join(dir, "bin", "age"), 0o755);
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
  expect(run(["test", folder])).toMatchObject({ status: 0, text: expect.stringContaining("PASSED: daily/x has 1 tables and 2 bags, with 2 photos, 0 missing.") });
  // A path with /ledger/ in it once made the count wrong.
  const out = join(dir, "ledger", "out");
  expect(run(["open", folder, out]).status).toBe(0);
  expect(readFileSync(join(out, "photos/users/2/images/bags/2.webp"), "utf8")).toBe("two");
  expect(readFileSync(join(out, "photos/ledger/purged/ab"), "utf8")).toBe("2026-12-30");
  expect(readFileSync(join(out, "dump.sql"), "utf8")).toContain("PRAGMA");
  expect(run(["open", folder, out])).toMatchObject({ status: 1, text: expect.stringContaining("already has") });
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

test("refuses damaged, incomplete and unfinished copies, and the wrong key", async () => {
  const good = await makeCopy("source");
  const change = (name: string, edit: (folder: string) => void) => {
    const folder = join(dir, name);
    cpSync(good, folder, { recursive: true });
    edit(folder);
    return run(["test", folder]);
  };
  expect(change("damaged", (f) => writeFileSync(join(f, "photos-001.tar.age"), "x"))).toMatchObject({ status: 1, text: expect.stringContaining("missing or damaged") });
  expect(change("incomplete", (f) => rmSync(join(f, "db.sql.gz.age")))).toMatchObject({ status: 1, text: expect.stringContaining("missing or damaged") });
  expect(change("unfinished", (f) => rmSync(join(f, "manifest.json.age")))).toMatchObject({ status: 1, text: expect.stringContaining("wasn't finished") });
  expect(run(["test", good], `${await generateHybridIdentity()}\n`).status).not.toBe(0);
  expect(run(["test", good], "no key here\n")).toMatchObject({ status: 1, text: expect.stringContaining("No private key") });
}, 30_000);

/** Pastes into a real terminal, then reads the next line the way a shell would. No `stty` there, since changing modes can drop input. */
const paste = (folder: string, text: string, interrupt = false) => {
  const harness = `
import os, pty, select, sys, time
text = sys.stdin.buffer.read()
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-c", '"$0" test "$1"; echo "EXIT $?"; stty -a | grep -oE -- "-?(echo|icanon)( |;|$)" | tr -d "\\\\n"; echo; IFS= read -r -t 1 LEFT; echo "LEFT[$LEFT]"', sys.argv[1], sys.argv[2]])
out, sent, end = b"", False, time.time() + 25
while time.time() < end:
    if select.select([fd], [], [], 0.2)[0]:
        try: chunk = os.read(fd, 65536)
        except OSError: break
        if not chunk: break
        out += chunk
    if not sent and b"Paste" in out:
        sent = True
        time.sleep(0.2)
        while text:
            text = text[os.write(fd, text[:256]):]
        if sys.argv[3] == "1":
            time.sleep(0.2)
            os.write(fd, b"\\x03")
sys.stdout.buffer.write(out)
`;
  const { stdout, stderr } = spawnSync("python3", ["-c", harness, SCRIPT, folder, interrupt ? "1" : "0"], { input: text, encoding: "utf8", env: environment() });
  return stdout + stderr;
};

test("in a terminal, takes a pasted key file and leaves nothing for the shell", async () => {
  const folder = await makeCopy("pasted");
  const secret = identity.slice(0, 30);
  for (const text of [keyFile(), `${identity}\n`, `${keyFile()}echo leftover\nmore\n`]) {
    const out = paste(folder, text);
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
  const stopped = paste(good, `# public key: ${recipient}\nanother line\n`, true);
  expect(stopped).toContain("LEFT[]");
  expect(stopped).not.toMatch(/-echo\b/);
  rmSync(join(good, "db.sql.gz.age"));
  const failed = paste(good, `${keyFile()}${identity}\n`);
  expect(failed).toContain("EXIT 1");
  expect(failed).toContain("LEFT[]");
  expect(failed).not.toContain(identity.slice(0, 30));
}, 60_000);
