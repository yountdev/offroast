import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("pins every action to a full commit hash", async () => {
  const folder = ".github/workflows";
  const files = (await readdir(folder)).filter((f) => /\.ya?ml$/.test(f));
  const uses = (await Promise.all(files.map((f) => readFile(join(folder, f), "utf8")))).flatMap((text) => text.match(/\buses: (?!\.\/).*/g) ?? []);
  expect(uses.length).toBeGreaterThan(0);
  for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
});

it("audits every non-root npm directory tracked by Dependabot", async () => {
  const [audit, dependabot] = await Promise.all([
    readFile(".github/workflows/audit.yml", "utf8"),
    readFile(".github/dependabot.yml", "utf8"),
  ]);
  const activeDependabot = dependabot.replace(/^\s*#.*$/gm, "");
  const npmBlocks = activeDependabot
    .split(/\n(?=\s*-\s+package-ecosystem:)/)
    .filter((block) => /package-ecosystem:\s*["']?npm["']?\b/.test(block));
  const directories = npmBlocks.flatMap((block) => {
    const inline = block.match(/^\s*directories:\s*\[([^\]]*)\]/m);
    if (inline) return inline[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, ""));
    const list = block.match(/^\s*directories:\s*\n((?:\s*-\s+.+\n?)+)/m);
    if (list) return list[1].match(/^\s*-\s+(.+)$/gm)?.map((line) => line.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, "")) ?? [];
    const single = block.match(/^\s*directory:\s*(.+)$/m);
    return single ? [single[1].trim().replace(/^["']|["']$/g, "")] : [];
  });
  const nonRootDirs = directories.map((dir) => dir.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  expect(nonRootDirs.length).toBeGreaterThan(0);

  const activeAudit = audit.replace(/^\s*#.*$/gm, "");
  for (const dir of nonRootDirs) {
    const escaped = dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(activeAudit).toMatch(
      new RegExp(`\\bnpm\\s+(?:audit\\b[^\\n]*--prefix(?:=|\\s+)["']?${escaped}["']?(?:\\s|$)|--prefix(?:=|\\s+)["']?${escaped}["']?\\s+audit\\b)`),
    );
  }
});

it.each([
  ["reorder-dump.mjs", "PRAGMA defer_foreign_keys=TRUE;\n"],
  ["backup-to-sql.mjs", JSON.stringify({ format: "offroast", version: 1 })],
])("%s says to delete the export, outside the SQL", async (script, input) => {
  const dir = await mkdtemp(join(tmpdir(), "restore-"));
  try {
    const file = join(dir, "input");
    await writeFile(file, input);
    const { stdout, stderr } = await run(process.execPath, [`scripts/restore/${script}`, file]);
    expect(stderr).toContain("~/offroast-exports");
    expect(stderr).toContain(file);
    expect(stdout).not.toContain("Reminder");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
