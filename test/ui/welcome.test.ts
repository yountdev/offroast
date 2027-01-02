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
    close: vi.fn(),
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

  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toContain("a photo didn’t copy"));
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

  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toContain("2 photos didn’t copy"));
  expect(assign).not.toHaveBeenCalled();
  const passkeyLink = screen.getByRole("link", { name: "Add a passkey" });
  expect(passkeyLink.getAttribute("href")).toBe("/settings/account?from=email#passkeys");
  expect(passkeyLink.classList.contains("btn-quiet")).toBe(false);
  const queueLink = screen.getByRole("link", { name: "See your bags" });
  expect(queueLink.getAttribute("href")).toBe("/");
  expect(queueLink.classList.contains("btn-quiet")).toBe(true);
});

it("keeps focus on the aria-disabled button, guards repeat and secondary activations, announces progress persistently, and focuses the primary link on missed photos", async () => {
  readAddedBags.mockResolvedValue(makeBags(2, true));
  let resolveImport!: (value: unknown) => void;
  importDemoBags.mockImplementation(() => new Promise((resolve) => (resolveImport = resolve)));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("err", { status: 500 })),
  );

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");

  // Persistent live regions are mounted before activation.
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

  const passkeyBtn = screen.getByRole("button", { name: "Copy bags and add a passkey" });
  const copyOnlyBtn = screen.getByRole("button", { name: "Copy bags only" });

  passkeyBtn.focus();
  await user.keyboard("{Enter}");

  // Both buttons use aria-disabled while busy, focus stays on the activated button.
  expect(passkeyBtn.getAttribute("aria-disabled")).toBe("true");
  expect(copyOnlyBtn.getAttribute("aria-disabled")).toBe("true");
  expect(passkeyBtn.hasAttribute("disabled")).toBe(false);
  expect(copyOnlyBtn.hasAttribute("disabled")).toBe(false);
  expect(document.activeElement).toBe(passkeyBtn);

  // Repeat activations and clicks on the secondary button are ignored while busy.
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  await user.click(copyOnlyBtn);
  expect(importDemoBags).toHaveBeenCalledTimes(1);

  await waitFor(() => expect(status.textContent).toBe("Copying…"));
  expect(screen.getAllByRole("status")).toEqual([status]);

  resolveImport({
    data: {
      bags: [
        { id: 1, key: "1", photo: true },
        { id: 2, key: "2", photo: true },
      ],
    },
  });

  await waitFor(() => expect(alert.textContent).toContain("2 photos didn’t copy"));
  expect(screen.getAllByRole("alert")).toEqual([alert]);
  expect(alert.classList.contains("sr-only")).toBe(false);
  expect(screen.getAllByText(/2 photos didn’t copy/)).toHaveLength(1);
  expect(status.textContent).toBe("");

  // Target was not overwritten by the blocked secondary click, and focus moved to primary link.
  const passkeyLink = screen.getByRole("link", { name: "Add a passkey" });
  await waitFor(() => expect(document.activeElement).toBe(passkeyLink));
});

it("moves focus to See your bags when Copy bags only finishes with missed photos and does not steal focus when tabbed away", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, true));
  importDemoBags.mockResolvedValue({ data: { bags: [{ id: 1, key: "1", photo: true }] } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("err", { status: 500 })),
  );

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");
  const copyOnlyBtn = screen.getByRole("button", { name: "Copy bag only" });
  copyOnlyBtn.focus();
  await user.keyboard("{Enter}");

  const seeBagLink = await screen.findByRole("link", { name: "See your bag" });
  await waitFor(() => expect(document.activeElement).toBe(seeBagLink));

  cleanup();

  // Second check: moving focus outside the control container prevents focus stealing.
  let resolveImport!: (value: unknown) => void;
  importDemoBags.mockImplementation(() => new Promise((resolve) => (resolveImport = resolve)));
  const outside = document.createElement("button");
  outside.textContent = "Outside link";
  document.body.appendChild(outside);

  try {
    render(Welcome);
    await screen.findByRole("checkbox");
    const btn = screen.getByRole("button", { name: "Copy bag only" });
    btn.focus();
    await user.keyboard("{Enter}");

    outside.focus();
    expect(document.activeElement).toBe(outside);

    resolveImport({ data: { bags: [{ id: 1, key: "1", photo: true }] } });
    await screen.findByRole("link", { name: "See your bag" });
    expect(document.activeElement).toBe(outside);
  } finally {
    outside.remove();
  }
});

it("announces import errors via the persistent alert and keeps focus on the trigger button for immediate retry", async () => {
  readAddedBags.mockResolvedValue(makeBags(1, false));
  importDemoBags
    .mockResolvedValueOnce({ error: { message: "The connection dropped. Try again." } })
    .mockResolvedValueOnce({ data: { bags: [{ id: 1, key: "1", photo: false }] } });

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");

  const alert = screen.getByRole("alert");
  const copyOnlyBtn = screen.getByRole("button", { name: "Copy bag only" });
  copyOnlyBtn.focus();
  await user.keyboard("{Enter}");

  await waitFor(() => expect(alert.textContent).toBe("The connection dropped. Try again."));
  expect(screen.getAllByRole("alert")).toEqual([alert]);
  expect(alert.classList.contains("sr-only")).toBe(false);
  expect(copyOnlyBtn.getAttribute("aria-disabled")).toBeNull();
  expect(document.activeElement).toBe(copyOnlyBtn);

  // Immediate keyboard retry works without re-focusing.
  await user.keyboard("{Enter}");
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(importDemoBags).toHaveBeenCalledTimes(2);
});

it("surfaces an alert when checking demo bags fails while keeping onboarding buttons usable", async () => {
  readAddedBags.mockRejectedValue(new Error("IndexedDB blocked"));

  render(Welcome);
  const user = userEvent.setup();
  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toContain("Couldn’t check this browser’s demo bags"));
  expect(alert.classList.contains("sr-only")).toBe(false);

  await user.click(screen.getByRole("button", { name: "Not now" }));
  expect(assign).toHaveBeenCalledWith("/");
});

it("closes the loaded handle on unmount and closes a late handle if unmounted before load resolves", async () => {
  const found = makeBags(1, false);
  readAddedBags.mockResolvedValueOnce(found);

  const first = render(Welcome);
  await screen.findByRole("checkbox");
  expect(found.close).not.toHaveBeenCalled();
  first.unmount();
  expect(found.close).toHaveBeenCalledTimes(1);

  let resolveLate!: (value: AddedBags | null) => void;
  readAddedBags.mockImplementationOnce(() => new Promise((resolve) => (resolveLate = resolve)));

  const second = render(Welcome);
  second.unmount();
  await waitFor(() => expect(readAddedBags).toHaveBeenCalledTimes(2));

  const lateFound = makeBags(1, false);
  resolveLate(lateFound);
  await waitFor(() => expect(lateFound.close).toHaveBeenCalledTimes(1));
});

it("resets progress, re-enables buttons, and allows retry if importAddedBags throws unexpectedly", async () => {
  const found = makeBags(1, false);
  readAddedBags.mockResolvedValue(found);
  importDemoBags
    .mockImplementationOnce(() => {
      throw new Error("Unexpected sync failure");
    })
    .mockResolvedValueOnce({ data: { bags: [{ id: 1, key: "1", photo: false }] } });

  render(Welcome);
  const user = userEvent.setup();
  await screen.findByRole("checkbox");

  const passkeyBtn = screen.getByRole("button", { name: "Copy bag and add a passkey" });
  const copyOnlyBtn = screen.getByRole("button", { name: "Copy bag only" });
  await user.click(copyOnlyBtn);

  const alert = screen.getByRole("alert");
  await waitFor(() => expect(alert.textContent).toBe("Couldn’t copy your demo bags. Try again."));
  expect(passkeyBtn.getAttribute("aria-disabled")).toBeNull();
  expect(copyOnlyBtn.getAttribute("aria-disabled")).toBeNull();
  expect(found.close).not.toHaveBeenCalled();

  await user.click(copyOnlyBtn);
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(found.close).toHaveBeenCalledTimes(1);
});
