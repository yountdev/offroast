import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditBag from "../../src/components/bags/EditBag.svelte";
import type { PickerLists } from "../../src/components/bags/types";
import type { Bag } from "../../src/lib/db/bags";
import { actions } from "../helpers/astro-actions";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lists: PickerLists = {
  roasters: [],
  origins: [],
  regions: [],
  producers: [],
  farms: [],
  processing: [],
  varietals: [],
  tasting_notes: [],
};

function bag(overrides: Partial<Bag>): Bag {
  return {
    id: 1,
    name: "Kamwangi AA",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: null,
    origin: null,
    amount_g: 250,
    roast_date: "2026-11-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: null,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    roast_level: null,
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-01 09:00:00",
    updated_at: "2026-11-01 09:00:00",
    ...overrides,
  };
}

const setup = (b: Bag, imgSrc: string | null = null) =>
  render(EditBag, { props: { bag: b, lists, today: "2026-12-10", imgSrc } });

it("uses the sectioned layout from Add bag, with Photo in the section nav", () => {
  setup(bag({}));
  expect(screen.getByRole("heading", { level: 1, name: "Edit bag" })).toBeTruthy();
  const labels = within(screen.getByRole("navigation", { name: "Form sections" }))
    .getAllByRole("button")
    .map((b) => b.querySelector("span")?.textContent);
  expect(labels).toEqual(["Bag", "Origin", "Coffee", "Photo"]);
  expect(screen.getByRole("heading", { name: "Delete bag" })).toBeTruthy();
});

it("shows the current photo thumbnail on load and clears it when removed", async () => {
  sessionStorage.clear();
  const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
  actions.bags.removeImage = vi.fn().mockResolvedValue({ data: { ok: true } });
  const { container } = setup(
    bag({ image_key: "images/bags/1-abc.webp" }),
    "/api/bags/1/image?v=images%2Fbags%2F1-abc.webp",
  );

  const img = screen.getByRole("img", { name: "Kamwangi AA" }) as HTMLImageElement;
  expect(img.getAttribute("src")).toBe("/api/bags/1/image?v=images%2Fbags%2F1-abc.webp");

  const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
  await fireEvent.input(nameInput, { target: { value: "Edited Kamwangi" } });
  await fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
  await fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

  await vi.waitFor(() => expect(actions.bags.removeImage).toHaveBeenCalledWith({ id: 1 }));
  expect(reload).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Remove image" })).toBeNull();
  expect(screen.queryByRole("img", { name: "Kamwangi AA" })).toBeNull();
  expect(container.querySelector("[data-photo-preview]")?.getAttribute("aria-hidden")).toBe("true");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Edited Kamwangi");
});

it("falls back to the empty frame when the photo fails to load", async () => {
  const { container } = setup(bag({ image_key: "images/bags/1-broken.webp" }), "/api/bags/1/image?v=broken");
  const img = screen.getByRole("img", { name: "Kamwangi AA" });
  await fireEvent.error(img);
  expect(screen.queryByRole("img", { name: "Kamwangi AA" })).toBeNull();
  expect(container.querySelector("[data-photo-preview]")?.getAttribute("aria-hidden")).toBe("true");
  expect(screen.getByText("Upload photo")).toBeTruthy();
});

it("falls back to the empty frame when the photo failed before the listener attached", async () => {
  const proto = HTMLImageElement.prototype;
  const complete = vi.spyOn(proto, "complete", "get").mockReturnValue(true);
  Object.defineProperty(proto, "decode", { configurable: true, value: () => Promise.reject(new Error("broken")) });
  try {
    setup(bag({ image_key: "images/bags/1-broken.webp" }), "/api/bags/1/image?v=broken");
    await vi.waitFor(() => expect(screen.queryByRole("img", { name: "Kamwangi AA" })).toBeNull());
  } finally {
    complete.mockRestore();
    Reflect.deleteProperty(proto, "decode");
  }
});

it("updates the thumbnail immediately on upload and revokes prior object URLs on replace and unmount", async () => {
  let seq = 0;
  const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:preview-${++seq}`);
  const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify({ image_key: "k1" }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ image_key: "k2" }), { status: 200 }));

  try {
    const { container, unmount } = setup(bag({}));
    expect(screen.queryByRole("img", { name: "Kamwangi AA" })).toBeNull();
    expect(container.querySelector("[data-photo-preview]")?.getAttribute("aria-hidden")).toBe("true");

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
    await fireEvent.change(fileInput, { target: { files: [first] } });

    await vi.waitFor(() => {
      const img = screen.getByRole("img", { name: "Kamwangi AA" });
      expect(img.getAttribute("src")).toBe("blob:preview-1");
    });
    expect(revokeUrl).not.toHaveBeenCalled();

    const second = new File(["second"], "second.jpg", { type: "image/jpeg" });
    await fireEvent.change(fileInput, { target: { files: [second] } });

    await vi.waitFor(() => {
      const img = screen.getByRole("img", { name: "Kamwangi AA" });
      expect(img.getAttribute("src")).toBe("blob:preview-2");
    });
    expect(revokeUrl).toHaveBeenCalledWith("blob:preview-1");

    unmount();
    expect(revokeUrl).toHaveBeenCalledWith("blob:preview-2");
  } finally {
    createUrl.mockRestore();
    revokeUrl.mockRestore();
    fetchMock.mockRestore();
  }
});

it("updates the thumbnail to the saved image URL when picking from a product page", async () => {
  actions.bags.listImages = vi.fn().mockResolvedValue({
    data: { urls: ["https://example.com/1.jpg", "https://example.com/2.jpg"] },
  });
  actions.bags.setImageFromUrl = vi.fn().mockResolvedValue({
    data: { image_key: "picked-42" },
  });

  setup(bag({ product_url: "https://example.com/coffee" }));
  await fireEvent.click(screen.getByRole("button", { name: "Pick image" }));
  const choice = await screen.findByRole("button", { name: "Use photo 2" });
  expect(choice.hasAttribute("data-photo-choice")).toBe(true);
  await fireEvent.click(choice);

  await vi.waitFor(() => {
    const img = screen.getByRole("img", { name: "Kamwangi AA" });
    expect(img.getAttribute("src")).toBe("/api/bags/1/image?v=picked-42");
  });
  expect(screen.queryByRole("button", { name: "Use photo 2" })).toBeNull();
});

it("saves and replaces the edit page with the bag page", async () => {
  actions.bags.update = vi.fn().mockResolvedValue({ data: {} });
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {});
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  setup(bag({}));
  await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
  await fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await vi.waitFor(() =>
    expect(actions.bags.update).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: "Renamed" })),
  );
  await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/bags/1"));
  expect(assign).not.toHaveBeenCalled();
});

it("goes back after saving when it was opened from inside the app", async () => {
  actions.bags.update = vi.fn().mockResolvedValue({ data: {} });
  const back = vi.spyOn(history, "back").mockImplementation(() => {});
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  history.replaceState({ index: 1 }, "");
  try {
    setup(bag({}));
    await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(back).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "");
  }
});

it("docks [data-form-actions] to bottom: 0 with safe-area padding and preserves Delete bag bottom breathing room", () => {
  const { container } = setup(bag({}));
  const actionsBar = container.querySelector("[data-form-actions]")!;
  expect(actionsBar.className).toContain("max-md:bottom-0");
  expect(actionsBar.className).toContain("max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]");
  expect(actionsBar.className).not.toContain("max-md:bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))]");

  const footer = container.querySelector("[data-form-footer]")!;
  expect(footer.className).toContain("max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))]");
  expect(within(footer as HTMLElement).getByRole("heading", { name: "Delete bag" })).toBeTruthy();
});

it("keeps warning about unsaved edits when deleting fails", async () => {
  sessionStorage.clear();
  actions.bags.delete = vi.fn().mockResolvedValue({ error: { message: "Nope" } });
  setup(bag({}));
  await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Edited" } });
  await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
  await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
  await vi.waitFor(() => expect(screen.getByText("Nope")).toBeTruthy());
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it("rejects invalid file types, files over 5 MB, and local read failures in BagPhoto without issuing a fetch", async () => {
  const shrinkMod = await import("../../src/lib/shrink-photo");
  const fetchMock = vi.spyOn(globalThis, "fetch");
  try {
    const { container } = setup(bag({}));
    const photoSection = container.querySelector<HTMLElement>('[data-form-section="photo"]')!;
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    await fireEvent.change(fileInput, {
      target: { files: [new File(["pdf"], "doc.pdf", { type: "application/pdf" })] },
    });
    await vi.waitFor(() => {
      expect(photoSection.querySelector('[role="alert"]')?.textContent).toBe(
        "Choose a JPEG, PNG, WebP, AVIF, or GIF image.",
      );
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.gif", { type: "image/gif" })] },
    });
    await vi.waitFor(() => {
      expect(photoSection.querySelector('[role="alert"]')?.textContent).toBe("Choose an image under 5 MB.");
    });
    expect(fetchMock).not.toHaveBeenCalled();

    vi.spyOn(shrinkMod, "shrinkPhoto").mockRejectedValueOnce(new Error("decode crash"));
    await fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array([0xff, 0xd8])], "bad.jpg", { type: "image/jpeg" })] },
    });
    await vi.waitFor(() => {
      expect(photoSection.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn’t read that image. Try another file.",
      );
    });
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    fetchMock.mockRestore();
  }
});
