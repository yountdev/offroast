// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

const renameSavedPasskeys = vi.hoisted(() => vi.fn());
const setKeyboardShortcutsEnabled = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/passkey-names", () => ({ renameSavedPasskeys }));
vi.mock("../../src/lib/shortcuts", () => ({ setKeyboardShortcutsEnabled }));
vi.mock("astro:transitions/client", () => ({ navigate: vi.fn() }));
vi.mock("../../src/scripts/app-nav", () => ({ initAppNav: vi.fn() }));

test("the layout passes each page's sign-in time and account code to the passkey rename", async () => {
  // The script inside App.astro, as the browser loads it.
  const script = "../../src/layouts/App.astro?astro&type=script&index=0&lang.ts";
  await import(/* @vite-ignore */ script);

  // Moving between pages swaps the document without running the script again.
  for (const [signedInAt, code, shortcuts] of [
    ["2026-12-23T10:00:00.000Z", "abc", "0"],
    ["2026-12-23T11:00:00.000Z", undefined, "1"],
  ] as const) {
    document.body.innerHTML = `<main id="main-content" data-signed-in="${signedInAt}"${code ? ` data-passkey-rename="${code}"` : ""} data-keyboard-shortcuts="${shortcuts}"></main>`;
    document.dispatchEvent(new Event("astro:page-load"));
    expect(renameSavedPasskeys).toHaveBeenLastCalledWith(signedInAt, code);
    expect(setKeyboardShortcutsEnabled).toHaveBeenLastCalledWith(shortcuts === "1");
  }
  expect(renameSavedPasskeys).toHaveBeenCalledTimes(2);
});
