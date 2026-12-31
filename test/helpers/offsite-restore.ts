import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { Encrypter, generateHybridIdentity, identityToRecipient } from "age-encryption";
import { expect } from "vitest";
import { tarWriter } from "../../workers/backup/tar";

export type Stop = "" | "early" | "once" | "twice" | "close" | "quit";

export interface MakeCopyOptions {
  photos?: number;
  missing?: number;
  sql?: string;
  made?: string;
  files?: Record<string, string>;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface PasteOptions {
  tmpDir?: string;
  outDir?: string;
}

const SCRIPT = resolve("scripts/restore/offsite.sh");

const PTY_HARNESS = `
import os, pty, select, sys, time

def wait_for_cleanup(pid, tmp_dir, out_dir, timeout=5.0):
    deadline = time.time() + timeout
    reaped = False
    while time.time() < deadline:
        if not reaped:
            try:
                waited, _ = os.waitpid(pid, os.WNOHANG)
                if waited == pid:
                    reaped = True
            except ChildProcessError:
                reaped = True
        pg_alive = True
        try:
            os.killpg(pid, 0)
        except ProcessLookupError:
            pg_alive = False
        except PermissionError:
            pg_alive = True
        tmp_empty = not tmp_dir or not os.path.isdir(tmp_dir) or not os.listdir(tmp_dir)
        out_empty = not out_dir or not os.path.isdir(out_dir) or not os.listdir(out_dir)
        if reaped and not pg_alive and tmp_empty and out_empty:
            return
        time.sleep(0.025)

text, stop, hold = sys.stdin.buffer.read(), sys.argv[1], os.environ["HOLD"]
tmp_dir = os.environ.get("MKTEMP_DIR", "")
out_dir = os.environ.get("OFFSITE_OUT_DIR", "")
if stop in ("", "early"):
    del os.environ["HOLD"]
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-c", '"$0" "$@"; echo "EXIT $?"; stty -a | grep -oE -- "-?(echo|icanon)( |;|$)" | tr -d "\\n"; echo; IFS= read -r -t 1 LEFT; echo "LEFT[$LEFT]"', *sys.argv[2:]])
out, sent, stopped, end = b"", False, False, time.time() + 25
closed_fd = False
while time.time() < end:
    if select.select([fd], [], [], 0.05)[0]:
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
    if not sent and b"Paste" in out:
        sent = True
        time.sleep(0.2)
        while text:
            text = text[os.write(fd, text[:256]):]
        if stop == "early":
            time.sleep(0.2)
            os.write(fd, b"\\x03")
    if stop in ("once", "twice", "close", "quit") and not stopped and os.path.exists(hold):
        stopped = True
        if stop == "close":
            os.close(fd)
            closed_fd = True
            wait_for_cleanup(pid, tmp_dir, out_dir)
            break
        os.write(fd, b"\\x1c" if stop == "quit" else b"\\x03")
        if stop == "twice":
            time.sleep(0.1)
            os.write(fd, b"\\x03")
        if stop == "quit":
            wait_for_cleanup(pid, tmp_dir, out_dir)
            break
if not closed_fd:
    try:
        os.close(fd)
    except OSError:
        pass
try:
    os.waitpid(pid, os.WNOHANG)
except ChildProcessError:
    pass
sys.stdout.buffer.write(out)
`;

export async function createOffsiteRestoreFixture() {
  const dir = mkdtempSync(join(tmpdir(), "offsite-restore-"));
  const identity = await generateHybridIdentity();
  const recipient = await identityToRecipient(identity);
  let pasteSeq = 0;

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
  const defaultTmp = join(dir, "tmp");
  mkdirSync(defaultTmp);
  writeFileSync(
    join(dir, "bin", "mktemp"),
    `#!/bin/sh\nexec /usr/bin/mktemp -d "\${MKTEMP_DIR:-${defaultTmp}}/XXXXXX"\n`,
  );
  for (const tool of ["age", "mktemp"]) chmodSync(join(dir, "bin", tool), 0o755);

  const encrypt = async (data: Uint8Array | string) => {
    const age = new Encrypter();
    age.addRecipient(recipient);
    return age.encrypt(typeof data === "string" ? new TextEncoder().encode(data) : data);
  };

  /** A copy as the backup Worker makes it. */
  const makeCopy = async (
    name: string,
    {
      photos = 2,
      missing = 0,
      sql: extra = "",
      made = "2027-01-10T07:31:00.000Z",
      files = { "images/bags/1.webp": "one", "users/2/images/bags/2.webp": "two" } as Record<string, string>,
    }: MakeCopyOptions = {},
  ) => {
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
        JSON.stringify({
          version: 1,
          dump: "daily/x",
          saved: made,
          tables: 1,
          photos,
          missing,
          purged: 1,
          files: list,
        }),
      ),
    );
    return folder;
  };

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

  const environment = (extraEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
    ...process.env,
    PATH: `${join(dir, "bin")}:${process.env.PATH}`,
    ...extraEnv,
  });

  const run = (args: string[], input = `${identity}\n`, options: RunOptions = {}) =>
    new Promise<{ status: number | null; text: string }>((resolveResult, reject) => {
      const child = spawn(SCRIPT, args, {
        cwd: options.cwd,
        env: environment(options.env),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      child.once("error", reject);
      child.once("close", (status) => {
        resolveResult({ status, text: stdout + stderr });
      });
    });

  const keyFile = () => `# created: 2026-12-23T00:00:00Z\n# public key: ${recipient}\n${identity}\n`;

  /**
   * Pastes into a real terminal, then reads the next line the way a shell would. No `stty` there, since changing modes
   * can drop input. `stop` interrupts right after the paste ("early"), or once the database is unpacked.
   */
  const paste = async (args: string[], text: string, stop: Stop = "", options: PasteOptions = {}) => {
    const HOLD = join(dir, `hold-${++pasteSeq}`);
    const tmpDir = options.tmpDir ?? defaultTmp;
    rmSync(HOLD, { force: true });
    const output = await new Promise<string>((resolveOutput, reject) => {
      const child = spawn("python3", ["-c", PTY_HARNESS, stop, SCRIPT, ...args], {
        env: environment({
          HOLD,
          MKTEMP_DIR: tmpDir,
          ...(options.outDir ? { OFFSITE_OUT_DIR: options.outDir } : {}),
        }),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.stdin.on("error", () => {});
      child.stdin.end(text);
      child.once("error", reject);
      child.once("close", () => {
        resolveOutput(stdout + stderr);
      });
    });
    if (!["", "early"].includes(stop)) expect(existsSync(HOLD)).toBe(true);
    return output;
  };

  const cleanup = () => rmSync(dir, { recursive: true, force: true });

  return {
    dir,
    identity,
    recipient,
    script: SCRIPT,
    encrypt,
    makeCopy,
    addList,
    environment,
    run,
    keyFile,
    paste,
    cleanup,
  };
}

export type OffsiteRestoreFixture = Awaited<ReturnType<typeof createOffsiteRestoreFixture>>;
