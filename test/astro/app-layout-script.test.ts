// @vitest-environment happy-dom
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseSync } from "vite";
import { expect, test, vi } from "vitest";

const renameSavedPasskeys = vi.hoisted(() => vi.fn());
const setKeyboardShortcutsEnabled = vi.hoisted(() => vi.fn());
const followDeviceTimeZone = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/passkey-names", () => ({ renameSavedPasskeys }));
vi.mock("../../src/lib/shortcuts", () => ({ setKeyboardShortcutsEnabled }));
vi.mock("../../src/lib/time-zone", () => ({ followDeviceTimeZone }));
vi.mock("astro:transitions/client", () => ({ navigate: vi.fn() }));
vi.mock("../../src/scripts/app-nav", () => ({ initAppNav: vi.fn() }));
vi.mock("../../src/scripts/mobile-sheet", () => ({ initMobileSheets: vi.fn() }));

const REPO_ROOT = process.cwd();

function runtimeImportSpecifiers(filePath: string, source: string): string[] {
  const { program } = parseSync(filePath, source, { lang: "ts" });
  const specifiers: string[] = [];
  for (const stmt of program.body) {
    if (stmt.type === "ImportDeclaration") {
      if (stmt.importKind === "type") continue;
      const named =
        stmt.specifiers.length > 0 &&
        stmt.specifiers.every((s) => s.type === "ImportSpecifier" && s.importKind === "type");
      if (!named) specifiers.push(stmt.source.value);
    } else if ((stmt.type === "ExportNamedDeclaration" || stmt.type === "ExportAllDeclaration") && stmt.source) {
      if (stmt.exportKind === "type") continue;
      const named =
        stmt.type === "ExportNamedDeclaration" &&
        stmt.specifiers.length > 0 &&
        stmt.specifiers.every((s) => s.exportKind === "type");
      if (!named) specifiers.push(stmt.source.value);
    }
  }
  return specifiers;
}

function resolveLocalImport(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.mts`, `${base}.js`, `${base}.mjs`, path.join(base, "index.ts")];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

function traceStaticImports(entries: Array<{ filePath: string; source?: string }>) {
  const visited = new Set<string>();
  const svelteImports: string[] = [];
  const queue = [...entries];

  while (queue.length > 0) {
    const entry = queue.shift();
    if (!entry) continue;
    const key = path.resolve(entry.filePath);
    if (visited.has(key)) continue;
    visited.add(key);

    const source = entry.source ?? readFileSync(key, "utf8");
    for (const specifier of runtimeImportSpecifiers(key, source)) {
      if (/^svelte(\/|$)/.test(specifier) || specifier.endsWith(".svelte")) {
        svelteImports.push(`${path.relative(REPO_ROOT, key)} -> ${specifier}`);
        continue;
      }
      if (specifier.startsWith(".")) {
        const resolved = resolveLocalImport(key, specifier);
        if (resolved) queue.push({ filePath: resolved });
      }
    }
  }

  return { visited, svelteImports };
}

test("the layout passes each page's sign-in time and account code to the passkey rename", async () => {
  // The script inside App.astro, as the browser loads it.
  const script = "../../src/layouts/App.astro?astro&type=script&index=0&lang.ts";
  await import(/* @vite-ignore */ script);

  // Moving between pages swaps the document without running the script again.
  for (const [signedInAt, code, shortcuts, timeZone] of [
    ["2026-12-23T10:00:00.000Z", "abc", "0", "America/New_York"],
    ["2026-12-23T11:00:00.000Z", undefined, "1", "Asia/Tokyo"],
  ] as const) {
    document.body.innerHTML = `<main id="main-content" data-signed-in="${signedInAt}"${code ? ` data-passkey-rename="${code}"` : ""} data-keyboard-shortcuts="${shortcuts}" data-time-zone="${timeZone}"></main>`;
    document.dispatchEvent(new Event("astro:page-load"));
    expect(renameSavedPasskeys).toHaveBeenLastCalledWith(signedInAt, code);
    expect(setKeyboardShortcutsEnabled).toHaveBeenLastCalledWith(shortcuts === "1");
    expect(followDeviceTimeZone).toHaveBeenLastCalledWith(timeZone);
  }
  expect(renameSavedPasskeys).toHaveBeenCalledTimes(2);
  expect(followDeviceTimeZone).toHaveBeenCalledTimes(2);
});

test("astro:after-swap dismisses active toasts on pathname change, keeps them on query-only updates, and flushes queued toasts", async () => {
  const { dismissToasts, queueToast, showToast } = await import("../../src/lib/toast");
  const script = "../../src/layouts/App.astro?astro&type=script&index=0&lang.ts";
  await import(/* @vite-ignore */ script);

  const original = location.pathname + location.search + location.hash;
  try {
    document.body.innerHTML = `<main id="main-content" tabindex="-1"></main><section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
    history.replaceState(null, "", "/");
    document.dispatchEvent(new Event("astro:after-swap"));

    showToast("El Paraiso thawed.", { undo: { type: "freeze", id: 5 } });
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(1);

    // Query-only filter update on Queue keeps the active toast intact.
    history.replaceState(null, "", "/?view=frozen");
    document.dispatchEvent(new Event("astro:after-swap"));
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(1);

    // Navigating to a different route clears the prior undo toast.
    history.replaceState(null, "", "/add");
    document.dispatchEvent(new Event("astro:after-swap"));
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(0);

    // Queued post-navigation toasts still display after clearing prior-route toasts.
    showToast("Stale toast");
    queueToast({ message: "Deleted El Paraiso.", undo: { type: "restore", id: 9 } });
    history.replaceState(null, "", "/all");
    document.dispatchEvent(new Event("astro:after-swap"));

    const toasts = document.querySelectorAll("[data-toast]");
    expect(toasts).toHaveLength(1);
    expect(toasts[0].querySelector("[data-toast-title]")?.textContent).toBe("Deleted");
  } finally {
    dismissToasts();
    sessionStorage.clear();
    history.replaceState(null, "", original);
  }
});

test("App.astro client script and app-nav static import graph do not pull in Svelte", () => {
  const appLayoutPath = path.join(REPO_ROOT, "src/layouts/App.astro");
  const appNavPath = path.join(REPO_ROOT, "src/scripts/app-nav.ts");
  const layoutSource = readFileSync(appLayoutPath, "utf8");
  const scriptBlocks = Array.from(layoutSource.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), (m) => m[1]);
  expect(scriptBlocks.length).toBeGreaterThan(0);

  const { visited, svelteImports } = traceStaticImports([
    { filePath: appLayoutPath, source: scriptBlocks.join("\n") },
    { filePath: appNavPath },
  ]);

  expect(visited.has(path.resolve(appNavPath))).toBe(true);
  expect(visited.has(path.resolve(REPO_ROOT, "src/scripts/mobile-sheet.ts"))).toBe(true);
  expect(visited.has(path.resolve(REPO_ROOT, "src/lib/focus-element.ts"))).toBe(true);
  expect(visited.has(path.resolve(REPO_ROOT, "src/lib/time-zone.ts"))).toBe(true);
  expect(visited.has(path.resolve(REPO_ROOT, "src/lib/unsaved.ts"))).toBe(true);
  expect(svelteImports).toEqual([]);
});
