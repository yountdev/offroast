import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AddedBags } from "../../src/demo/added";
import { flushMicrotasks } from "../helpers/timing";

const { importDemoBags, readAddedBags, shrinkPhoto } = vi.hoisted(() => ({
  importDemoBags: vi.fn(),
  readAddedBags: vi.fn(),
  shrinkPhoto: vi.fn(async (file: File) => file),
}));

vi.mock("astro:actions", () => ({ actions: { account: { importDemoBags } } }));
vi.mock("../../src/demo/added", () => ({ readAddedBags }));
vi.mock("../../src/lib/shrink-photo", () => ({ shrinkPhoto }));

import Welcome from "../../src/components/account/Welcome.svelte";

function makeBags(count: number, withPhotos: boolean): AddedBags {
  const bags = Array.from({ length: count }, (_, i) => ({
    key: String(i + 1),
    name: `Bag ${i + 1}`,
    title: `Bag ${i + 1}`,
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

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  importDemoBags.mockReset();
  readAddedBags.mockReset();
  shrinkPhoto.mockReset().mockImplementation(async (file: File) => file);
  assign = vi.fn();
  vi.stubGlobal("location", { assign });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps action buttons enabled immediately while storage check is pending", async () => {
  readAddedBags.mockImplementation(() => new Promise(() => {}));

  render(Welcome);
  const user = userEvent.setup();
  const passkeyButton = screen.getByRole("button", { name: "Add a passkey" });
  const skipButton = screen.getByRole("button", { name: "Not now" });
  expect((passkeyButton as HTMLButtonElement).disabled).toBe(false);
  expect((skipButton as HTMLButtonElement).disabled).toBe(false);

  await user.click(skipButton);
  expect(assign).toHaveBeenCalledWith("/");
});

it("pre-checks demo bag import, shows the excluded-data note, and lets users opt out", async () => {
  readAddedBags.mockResolvedValue(makeBags(2, false));

  render(Welcome);
  const user = userEvent.setup();
  const checkbox = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(checkbox.checked).toBe(true);
  expect(screen.getByText("Orders, prices and demo settings stay behind.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy bags and add a passkey" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy bags only" })).toBeTruthy();

  await user.click(checkbox);
  expect(checkbox.checked).toBe(false);
  await user.click(screen.getByRole("button", { name: "Add a passkey" }));
  expect(importDemoBags).not.toHaveBeenCalled();
  expect(assign).toHaveBeenCalledWith("/settings/account?from=email#passkeys");
});

it("uploads demo photos with bounded concurrency of 4 and updates live progress", async () => {
  const total = 10;
  readAddedBags.mockResolvedValue(makeBags(total, true));
  importDemoBags.mockResolvedValue({
    data: { bags: Array.from({ length: total }, (_, i) => ({ id: i + 101, key: String(i + 1), photo: true })) },
  });

  let inFlight = 0;
  let maxInFlight = 0;
  const gates: (() => void)[] = [];
  const fetchMock = vi.fn(async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise<void>((resolve) => gates.push(resolve));
    inFlight--;
    return new Response(JSON.stringify({ image_key: "ok" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(Welcome);
  const user = userEvent.setup();
  const checkbox = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(checkbox.checked).toBe(true);
  await user.click(screen.getByRole("button", { name: "Copy bags only" }));

  await waitFor(() => expect(gates).toHaveLength(4));
  expect(maxInFlight).toBe(4);
  expect(screen.getByRole("button", { name: `Copying photos (0/${total})…` })).toBeTruthy();

  // Release the first 2 uploads and verify progress updates and 2 new uploads start.
  gates.shift()!();
  gates.shift()!();
  await waitFor(() => expect(screen.getByRole("button", { name: `Copying photos (2/${total})…` })).toBeTruthy());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
  expect(maxInFlight).toBe(4);

  // Release all remaining uploads.
  while (fetchMock.mock.calls.length < total || gates.length > 0) {
    while (gates.length) gates.shift()!();
    await flushMicrotasks();
  }

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(maxInFlight).toBe(4);
  expect(fetchMock).toHaveBeenCalledTimes(total);
});

it("skips photo progress and redirects immediately when demo bags have no photos", async () => {
  readAddedBags.mockResolvedValue(makeBags(3, false));
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 1, key: "1", photo: true },
        { id: 2, key: "2", photo: true },
        { id: 3, key: "3", photo: true },
      ],
    },
  });
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");
  await user.click(screen.getByRole("button", { name: "Copy bags only" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(shrinkPhoto).not.toHaveBeenCalled();
});

it("reports missed photos and keeps the queue link when Copy bags only was chosen", async () => {
  readAddedBags.mockResolvedValue(makeBags(3, true));
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 1, key: "1", photo: true },
        { id: 2, key: "2", photo: true },
        { id: 3, key: "3", photo: true },
      ],
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response("err", { status: url.endsWith("/2/image") ? 500 : 200 })),
  );

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");
  await user.click(screen.getByRole("button", { name: "Copy bags only" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("a photo didn’t copy");
  expect(assign).not.toHaveBeenCalled();
  const primary = screen.getByRole("link", { name: "See your bags" });
  expect(primary.getAttribute("href")).toBe("/");
  expect(screen.queryByRole("link", { name: "Add a passkey" })).toBeNull();
});

it("preserves the passkey setup primary link and quiet queue link when photo upload fails after Copy bags and add a passkey", async () => {
  readAddedBags.mockResolvedValue(makeBags(2, true));
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 1, key: "1", photo: true },
        { id: 2, key: "2", photo: true },
      ],
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("err", { status: 500 })),
  );

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");
  await user.click(screen.getByRole("button", { name: "Copy bags and add a passkey" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("2 photos didn’t copy");
  expect(assign).not.toHaveBeenCalled();
  const passkeyLink = screen.getByRole("link", { name: "Add a passkey" });
  expect(passkeyLink.getAttribute("href")).toBe("/settings/account?from=email#passkeys");
  expect(passkeyLink.classList.contains("btn-quiet")).toBe(false);
  const queueLink = screen.getByRole("link", { name: "See your bags" });
  expect(queueLink.getAttribute("href")).toBe("/");
  expect(queueLink.classList.contains("btn-quiet")).toBe(true);
});
