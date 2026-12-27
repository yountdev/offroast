import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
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

it("uploads demo photos with bounded concurrency of 4 and updates live progress", async () => {
  const total = 10;
  readAddedBags.mockResolvedValue(makeBags(total, true));
  importDemoBags.mockResolvedValue({
    data: { bags: Array.from({ length: total }, (_, i) => ({ id: i + 101, key: String(i + 1) })) },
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
  const checkbox = await screen.findByRole("checkbox");
  await user.click(checkbox);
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
    await new Promise((r) => setTimeout(r, 5));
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
        { id: 1, key: "1" },
        { id: 2, key: "2" },
        { id: 3, key: "3" },
      ],
    },
  });
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  render(Welcome);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Copy bags only" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(shrinkPhoto).not.toHaveBeenCalled();
});

it("reports missed photos when some uploads fail", async () => {
  readAddedBags.mockResolvedValue(makeBags(3, true));
  importDemoBags.mockResolvedValue({
    data: {
      bags: [
        { id: 1, key: "1" },
        { id: 2, key: "2" },
        { id: 3, key: "3" },
      ],
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response("err", { status: url.endsWith("/2/image") ? 500 : 200 })),
  );

  render(Welcome);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Copy bags only" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("a photo didn’t copy");
  expect(assign).not.toHaveBeenCalled();
});
