import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AddedBags } from "../../src/demo/added";

const { importDemoBags, readAddedBags, shrinkPhoto } = vi.hoisted(() => ({
  importDemoBags: vi.fn(),
  readAddedBags: vi.fn(),
  shrinkPhoto: vi.fn(async (file: File) => file),
}));

vi.mock("astro:actions", () => ({ actions: { account: { importDemoBags } } }));
vi.mock("../../src/demo/added", () => ({ readAddedBags }));
vi.mock("../../src/lib/shrink-photo", () => ({ shrinkPhoto }));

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
  };
}

beforeEach(() => {
  importDemoBags.mockReset();
  readAddedBags.mockReset();
  shrinkPhoto.mockReset().mockImplementation(async (file: File) => file);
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

  const status = await screen.findByRole("status");
  expect(status.textContent).toContain("2 demo bags from this browser are now in your account");
  expect(screen.getByRole("link", { name: "See your bags" }).getAttribute("href")).toBe("/");
});

it("surfaces an alert when importing fails", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, false));
  importDemoBags.mockResolvedValue({ error: { message: "Storage busy." } });

  render(ImportDemoBags);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Import 1 bag" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Storage busy.");
});

it("hydrates on Settings even though it renders nothing on the server", () => {
  const page = readFileSync("src/pages/settings/account.astro", "utf8");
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
  await screen.findByRole("alert");

  expect(upload.mock.calls.map(([url]) => url).sort()).toEqual(["/api/bags/11/image", "/api/bags/12/image"]);
  expect(found.markImported).toHaveBeenCalledWith(["1", "2"]);
});
