import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AddedBags } from "../../src/demo/added";

const { importDemoBags, readAddedBags, shrinkPhoto, refresh, reloadWithToast } = vi.hoisted(() => ({
  importDemoBags: vi.fn(),
  readAddedBags: vi.fn(),
  shrinkPhoto: vi.fn(async (file: File) => file),
  refresh: vi.fn(),
  reloadWithToast: vi.fn(),
}));

vi.mock("astro:actions", () => ({ actions: { account: { importDemoBags } } }));
vi.mock("../../src/demo/added", () => ({ readAddedBags }));
vi.mock("../../src/lib/shrink-photo", () => ({ shrinkPhoto }));
vi.mock("../../src/lib/client", () => ({ refresh }));
vi.mock("../../src/lib/toast", () => ({ reloadWithToast }));

import ImportDemoBags from "../../src/components/account/ImportDemoBags.svelte";

function makeBags(count: number, withPhotos: boolean): AddedBags {
  const bags = Array.from({ length: count }, (_, i) => ({
    key: String(i + 1),
    name: `Demo Bag ${i + 1}`,
    title: `Demo Bag ${i + 1}`,
    state: "sealed" as const,
    opened_on: null,
    emptied_on: null,
    tags: [],
    freezes: [],
  })) as unknown as AddedBags["bags"];
  return {
    bags,
    markImported: vi.fn(),
    photo: (key) =>
      withPhotos ? new File([new Uint8Array([0xff, 0xd8, 0xff, 0xda])], `${key}.jpg`, { type: "image/jpeg" }) : null,
    close: vi.fn(),
  };
}

beforeEach(() => {
  importDemoBags.mockReset();
  readAddedBags.mockReset();
  shrinkPhoto.mockReset().mockImplementation(async (file: File) => file);
  refresh.mockReset();
  reloadWithToast.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("renders nothing when no demo bags are stored in the browser", async () => {
  readAddedBags.mockResolvedValue(null);
  const { container } = render(ImportDemoBags);
  await waitFor(() => expect(readAddedBags).toHaveBeenCalledTimes(1));
  expect(container.textContent?.trim()).toBe("");
});

it("lists found demo bags and imports them into the account", async () => {
  readAddedBags.mockResolvedValue(makeBags(2, false));
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 10, key: "1", photo: true },
        { id: 11, key: "2", photo: true },
      ],
    },
  });

  render(ImportDemoBags);
  const user = userEvent.setup();

  expect(await screen.findByText("Import demo bags")).toBeTruthy();
  expect(screen.getByText("Demo Bag 1")).toBeTruthy();
  expect(screen.getByText("Demo Bag 2")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Import 2 bags" }));

  const status = screen.getByRole("status");
  await waitFor(() => expect(status.textContent).toContain("2 demo bags from this browser are now in your account"));
  expect(screen.getByRole("link", { name: "See your bags" }).getAttribute("href")).toBe("/");
});

it("surfaces an alert when importing fails", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, false));
  importDemoBags.mockResolvedValue({ error: { message: "Storage busy." } });

  render(ImportDemoBags);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Import 1 bag" }));

  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toContain("Storage busy."));
});

it("hydrates on Settings even though it renders nothing on the server", () => {
  const page = readFileSync("src/pages/settings/data.astro", "utf8");
  expect(page).toMatch(/<ImportDemoBags client:(idle|load) \/>/);
});

it("uploads photos only where the server allows, and retries only failed bags", async () => {
  const found = makeBags(3, true);
  readAddedBags.mockResolvedValue(found);
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 10, key: "1", photo: false },
        { id: 11, key: "2", photo: true },
        { id: 12, key: "3", photo: true },
      ],
    },
  });
  const upload = vi.fn(async (url: string) => ({ ok: !url.includes("/12/") }));
  vi.stubGlobal("fetch", upload);

  render(ImportDemoBags);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Import 3 bags" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("a photo didn’t copy"));

  expect(upload.mock.calls.map(([url]) => url).sort()).toEqual(["/api/bags/11/image", "/api/bags/12/image"]);
  expect(found.markImported).toHaveBeenCalledWith(["1", "2"]);
});

it("keeps focus on the aria-disabled button while copying, uses persistent live regions, and moves focus on completion", async () => {
  readAddedBags.mockResolvedValue(makeBags(2, true));
  let resolveImport!: (value: unknown) => void;
  importDemoBags.mockImplementation(() => new Promise((resolve) => (resolveImport = resolve)));

  const photoGates: (() => void)[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          photoGates.push(() => resolve(new Response(JSON.stringify({ image_key: "ok" }), { status: 200 })));
        }),
    ),
  );

  render(ImportDemoBags);
  const user = userEvent.setup();
  const button = await screen.findByRole("button", { name: "Import 2 bags" });

  // Persistent live regions are mounted before the user activates import.
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  const status = screen.getByRole("status");
  const alert = screen.getByRole("alert");
  expect(status.getAttribute("aria-live")).toBe("polite");
  expect(status.getAttribute("aria-atomic")).toBe("true");
  expect(status.textContent).toBe("");
  expect(alert.getAttribute("aria-live")).toBe("assertive");
  expect(alert.getAttribute("aria-atomic")).toBe("true");
  expect(alert.classList.contains("sr-only")).toBe(true);
  expect(alert.textContent).toBe("");

  button.focus();
  await user.keyboard("{Enter}");

  // Trigger stays focusable with aria-disabled and ignores repeat activations.
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(document.activeElement).toBe(button);
  await user.click(button);
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  expect(importDemoBags).toHaveBeenCalledTimes(1);

  await waitFor(() => expect(status.textContent).toBe("Copying…"));
  expect(screen.getAllByRole("status")).toEqual([status]);

  resolveImport({
    data: {
      bags: [
        { id: 10, key: "1", photo: true },
        { id: 11, key: "2", photo: true },
      ],
    },
  });

  await waitFor(() => expect(photoGates).toHaveLength(2));
  await waitFor(() => expect(status.textContent).toBe("Copying photos (0/2)…"));
  expect(screen.getAllByRole("status")).toEqual([status]);

  for (const release of photoGates) release();

  const link = await screen.findByRole("link", { name: "See your bags" });
  expect(status.textContent).toBe(
    "2 demo bags from this browser are now in your account. Any that were already there were left as is.",
  );
  expect(screen.getAllByRole("status")).toEqual([status]);
  expect(screen.getAllByRole("alert")).toEqual([alert]);
  expect(alert.textContent).toBe("");
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it("does not steal focus if the user moved focus elsewhere while copying", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, false));
  let resolveImport!: (value: unknown) => void;
  importDemoBags.mockImplementation(() => new Promise((resolve) => (resolveImport = resolve)));

  const outside = document.createElement("button");
  outside.textContent = "Outside control";
  document.body.appendChild(outside);

  try {
    render(ImportDemoBags);
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Import 1 bag" });
    button.focus();
    await user.keyboard("{Enter}");

    outside.focus();
    expect(document.activeElement).toBe(outside);

    resolveImport({ data: { bags: [{ id: 10, key: "1", photo: false }] } });
    await screen.findByRole("link", { name: "See your bag" });
    expect(document.activeElement).toBe(outside);
  } finally {
    outside.remove();
  }
});

it("announces failures on the persistent alert without duplicating text and keeps focus on the button for retry", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, false));
  importDemoBags
    .mockResolvedValueOnce({ error: { message: "The connection dropped. Try again." } })
    .mockResolvedValueOnce({ data: { bags: [{ id: 10, key: "1", photo: false }] } });

  render(ImportDemoBags);
  const user = userEvent.setup();
  const button = await screen.findByRole("button", { name: "Import 1 bag" });
  const alert = screen.getByRole("alert");

  button.focus();
  await user.keyboard("{Enter}");

  await waitFor(() => expect(alert.textContent).toBe("The connection dropped. Try again."));
  expect(screen.getAllByRole("alert")).toEqual([alert]);
  expect(alert.classList.contains("sr-only")).toBe(false);
  expect(screen.getAllByText("The connection dropped. Try again.")).toHaveLength(1);
  expect(button.getAttribute("aria-disabled")).toBeNull();
  expect(document.activeElement).toBe(button);

  // Immediate keyboard retry succeeds and transfers focus to the replacement link.
  await user.keyboard("{Enter}");
  const link = await screen.findByRole("link", { name: "See your bag" });
  expect(importDemoBags).toHaveBeenCalledTimes(2);
  expect(alert.textContent).toBe("");
  expect(alert.classList.contains("sr-only")).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it("renders a visible alert when checking demo bags fails even with no found bags", async () => {
  readAddedBags.mockRejectedValue(new Error("IndexedDB unavailable"));

  render(ImportDemoBags);
  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toContain("Couldn’t check this browser’s demo bags"));
  expect(alert.classList.contains("sr-only")).toBe(false);
  expect(screen.queryByText("Import demo bags")).toBeNull();
});

it("closes the loaded handle on unmount and closes a late handle if unmounted before load resolves", async () => {
  const found = makeBags(1, false);
  readAddedBags.mockResolvedValueOnce(found);

  const first = render(ImportDemoBags);
  await screen.findByRole("button", { name: "Import 1 bag" });
  expect(found.close).not.toHaveBeenCalled();
  first.unmount();
  expect(found.close).toHaveBeenCalledTimes(1);

  let resolveLate!: (value: AddedBags | null) => void;
  readAddedBags.mockImplementationOnce(() => new Promise((resolve) => (resolveLate = resolve)));

  const second = render(ImportDemoBags);
  second.unmount();
  await waitFor(() => expect(readAddedBags).toHaveBeenCalledTimes(2));

  const lateFound = makeBags(1, false);
  resolveLate(lateFound);
  await waitFor(() => expect(lateFound.close).toHaveBeenCalledTimes(1));
});

it("resets progress, re-enables the import button, and allows retry if importAddedBags throws unexpectedly", async () => {
  const found = makeBags(1, false);
  readAddedBags.mockResolvedValue(found);
  importDemoBags
    .mockImplementationOnce(() => {
      throw new Error("Unexpected sync failure");
    })
    .mockResolvedValueOnce({ data: { bags: [{ id: 10, key: "1", photo: false }] } });

  render(ImportDemoBags);
  const user = userEvent.setup();
  const button = await screen.findByRole("button", { name: "Import 1 bag" });
  await user.click(button);

  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toBe("Couldn’t copy your demo bags. Try again."));
  expect(button.getAttribute("aria-disabled")).toBeNull();
  expect(button.textContent?.trim()).toBe("Import 1 bag");
  expect(found.close).not.toHaveBeenCalled();

  await user.click(button);
  await screen.findByRole("link", { name: "See your bag" });
  expect(found.close).toHaveBeenCalledTimes(1);
});

it("keeps the database open until a running import finishes after unmount", async () => {
  const found = makeBags(1, false);
  readAddedBags.mockResolvedValue(found);
  let finish!: (value: unknown) => void;
  importDemoBags.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

  const view = render(ImportDemoBags);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Import 1 bag" }));
  view.unmount();
  expect(found.close).not.toHaveBeenCalled();

  finish({ data: { bags: [{ id: 10, key: "1", photo: false }] } });
  await waitFor(() => expect(found.close).toHaveBeenCalled());
  expect(found.markImported).toHaveBeenCalledWith(["1"]);
});

it("queue variant copies demo bags and refreshes the queue immediately on clean import", async () => {
  const found = makeBags(2, false);
  readAddedBags.mockResolvedValue(found);
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 10, key: "1", photo: false },
        { id: 11, key: "2", photo: false },
      ],
    },
  });

  render(ImportDemoBags, { variant: "queue" });
  const user = userEvent.setup();

  expect(await screen.findByText("Copy 2 bags from the demo")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Copy 2 bags" }));

  await waitFor(() => expect(reloadWithToast).toHaveBeenCalledWith({ message: "Imported 2 demo bags." }));
  expect(found.close).toHaveBeenCalledTimes(1);
});

it("queue variant shows partial photo failure feedback and refreshes when the user chooses See your bags", async () => {
  const found = makeBags(2, true);
  readAddedBags.mockResolvedValue(found);
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 10, key: "1", photo: true },
        { id: 11, key: "2", photo: true },
      ],
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({ ok: !url.includes("/11/") })),
  );

  render(ImportDemoBags, { variant: "queue" });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Copy 2 bags" }));

  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("a photo didn’t copy"));
  expect(reloadWithToast).not.toHaveBeenCalled();
  expect(found.markImported).toHaveBeenCalledWith(["1"]);

  const seeBtn = screen.getByRole("button", { name: "See your bags" });
  await user.click(seeBtn);
  expect(refresh).toHaveBeenCalledTimes(1);
});
