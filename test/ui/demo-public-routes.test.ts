import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("public documentation links in /demo", () => {
  const assign = vi.fn();
  const replace = vi.fn();

  beforeEach(() => {
    assign.mockClear();
    replace.mockClear();
    localStorage.clear();
    document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
    vi.stubGlobal("location", {
      origin: "https://offroast.app",
      pathname: "/demo",
      search: "",
      hash: "#/",
      href: "https://offroast.app/demo#/",
      assign,
      replace,
      reload: vi.fn(),
    });
    vi.resetModules();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("renders plain root-relative Help, Changelog, Privacy, and Terms links in VersionFooter", async () => {
    const [{ render }, { default: VersionFooter }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/components/nav/VersionFooter.svelte"),
    ]);
    const { getByRole } = render(VersionFooter, { props: { path: "/" } });

    expect(getByRole("link", { name: "Help" }).getAttribute("href")).toBe("/help");
    expect(getByRole("link", { name: "Changelog" }).getAttribute("href")).toBe("/changelog");
    expect(getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    expect(getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms");
  });

  it("navigates release update and changelog anchor toasts to /changelog without /demo# prefix", async () => {
    const [{ route }, { dismissToasts, notifyIfUpdated, showToast }] = await Promise.all([
      import("../../src/lib/client"),
      import("../../src/lib/toast"),
    ]);
    try {
      localStorage.setItem("offroast-build", "aaaaaaa+1");
      notifyIfUpdated({ version: "1.3.0-dev", commit: "bbbbbbb", build: "2", preview: true });

      const previewAction = document.querySelector<HTMLButtonElement>("[data-toast-action]");
      expect(previewAction?.textContent).toBe("Changelog");
      previewAction?.click();
      expect(assign).toHaveBeenLastCalledWith("/changelog");

      dismissToasts();
      showToast("v1.3.0", {
        id: "release-anchor-test",
        link: { label: "Changelog", href: route("/changelog#release-2026-04-01") },
      });
      const releaseAction = document.querySelector<HTMLButtonElement>("[data-toast-action]");
      expect(releaseAction?.textContent).toBe("Changelog");
      releaseAction?.click();
      expect(assign).toHaveBeenLastCalledWith("/changelog#release-2026-04-01");
    } finally {
      dismissToasts();
    }
  });
});
