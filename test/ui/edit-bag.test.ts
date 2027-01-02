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

// The form, photo and delete sections each keep their own alert mounted.
const photoAlert = () =>
  document
    .querySelector('input[type="file"]')!
    .closest("label")!
    .parentElement!.parentElement!.querySelector<HTMLElement>('[role="alert"]')!;

it("pre-mounts a persistent alert live region and links aria-invalid and aria-describedby on BagPhoto controls", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch");
  try {
    const { container } = setup(
      bag({
        product_url: "https://example.com/coffee",
        image_key: "images/bags/1-abc.webp",
      }),
      "/api/bags/1/image?v=images%2Fbags%2F1-abc.webp",
    );

    const alert = photoAlert();
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("block")).toBe(true);
    expect(alert.classList.contains("empty:hidden")).toBe(true);
    expect(alert.textContent).toBe("");
    expect(alert.id).toBeTruthy();

    const photoSection = screen.getByRole("heading", { name: "Photo" }).closest("section")!;
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const pickBtn = screen.getByRole("button", { name: "Change image" });
    const removeBtn = screen.getByRole("button", { name: "Remove image" });
    const hint = photoSection.querySelector("small")!;

    expect(hint.id).toBeTruthy();
    expect(fileInput.getAttribute("aria-invalid")).toBeNull();
    expect(fileInput.getAttribute("aria-describedby")).toBe(hint.id);
    expect(pickBtn.getAttribute("aria-describedby")).toBeNull();
    expect(removeBtn.getAttribute("aria-describedby")).toBeNull();

    await fireEvent.change(fileInput, {
      target: { files: [new File(["pdf"], "doc.pdf", { type: "application/pdf" })] },
    });

    await vi.waitFor(() => {
      expect(alert.textContent).toBe("Choose a JPEG, PNG, WebP, AVIF, or GIF image.");
    });
    expect(photoAlert()).toBe(alert);
    expect(photoSection.querySelector("small")).toBeNull();
    expect(fileInput.getAttribute("aria-invalid")).toBe("true");
    expect(fileInput.getAttribute("aria-describedby")).toBe(alert.id);
    expect(pickBtn.getAttribute("aria-describedby")).toBe(alert.id);
    expect(removeBtn.getAttribute("aria-describedby")).toBe(alert.id);
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    fetchMock.mockRestore();
  }
});

it("uses aria-disabled guards during upload and restores focus to uploadInput when upload finishes", async () => {
  const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-upload");
  const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const pending = Promise.withResolvers<Response>();
  const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(pending.promise);
  const listImages = vi.fn().mockResolvedValue({ data: { urls: [] } });
  actions.bags.listImages = listImages;

  try {
    const { container } = setup(
      bag({
        product_url: "https://example.com/coffee",
        image_key: "images/bags/1-abc.webp",
      }),
      "/api/bags/1/image?v=images%2Fbags%2F1-abc.webp",
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const pickBtn = screen.getByRole("button", { name: "Change image" }) as HTMLButtonElement;
    const removeBtn = screen.getByRole("button", { name: "Remove image" }) as HTMLButtonElement;

    fileInput.focus();
    const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
    await fireEvent.change(fileInput, { target: { files: [first] } });

    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-disabled")).toBe("true");
    });
    expect(fileInput.disabled).toBe(false);
    expect(pickBtn.getAttribute("aria-disabled")).toBe("true");
    expect(pickBtn.disabled).toBe(false);
    expect(removeBtn.getAttribute("aria-disabled")).toBe("true");
    expect(removeBtn.disabled).toBe(false);

    // Click and change on uploadInput are guarded while busy.
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    fileInput.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);

    const second = new File(["second"], "second.jpg", { type: "image/jpeg" });
    await fireEvent.change(fileInput, { target: { files: [second] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fileInput.value).toBe("");

    // Other photo triggers are guarded while busy.
    await fireEvent.click(pickBtn);
    await fireEvent.click(removeBtn);
    expect(listImages).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Yes, remove" })).toBeNull();

    // Simulate focus dropping to body while upload is in flight; focus returns to uploadInput when done.
    (document.activeElement as HTMLElement | null)?.blur?.();
    pending.resolve(new Response(JSON.stringify({ image_key: "k-new" }), { status: 200 }));

    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-disabled")).toBeNull();
      expect(document.activeElement).toBe(fileInput);
    });
  } finally {
    createUrl.mockRestore();
    revokeUrl.mockRestore();
    fetchMock.mockRestore();
  }
});

it("preserves and restores focus with aria-disabled guards across product image pick and choice selection", async () => {
  const listReq1 = Promise.withResolvers<{ error?: { message: string }; data?: { urls: string[] } }>();
  const listReq2 = Promise.withResolvers<{ error?: { message: string }; data?: { urls: string[] } }>();
  const setReq1 = Promise.withResolvers<{ error?: { message: string }; data?: { image_key: string } }>();
  const setReq2 = Promise.withResolvers<{ error?: { message: string }; data?: { image_key: string } }>();

  const listImages = vi.fn().mockReturnValueOnce(listReq1.promise).mockReturnValueOnce(listReq2.promise);
  const setImageFromUrl = vi.fn().mockReturnValueOnce(setReq1.promise).mockReturnValueOnce(setReq2.promise);
  actions.bags.listImages = listImages;
  actions.bags.setImageFromUrl = setImageFromUrl;

  setup(bag({ product_url: "https://example.com/coffee" }));

  const alert = photoAlert();
  const pickBtn = screen.getByRole("button", { name: "Pick image" }) as HTMLButtonElement;
  pickBtn.focus();
  await fireEvent.click(pickBtn);

  expect(pickBtn.getAttribute("aria-disabled")).toBe("true");
  expect(pickBtn.disabled).toBe(false);
  expect(document.activeElement).toBe(pickBtn);

  // Duplicate click while fetching is ignored.
  await fireEvent.click(pickBtn);
  expect(listImages).toHaveBeenCalledTimes(1);

  // Error path restores focus to pickTrigger if focus fell to body.
  pickBtn.blur();
  listReq1.resolve({ error: { message: "Couldn’t reach product page." } });
  await vi.waitFor(() => {
    expect(alert.textContent).toBe("Couldn’t reach product page.");
    expect(document.activeElement).toBe(pickBtn);
  });
  expect(pickBtn.getAttribute("aria-disabled")).toBeNull();
  expect(pickBtn.getAttribute("aria-describedby")).toBe(alert.id);

  // Fetch choices, then test choice selection error + success focus handling.
  await fireEvent.click(pickBtn);
  listReq2.resolve({ data: { urls: ["https://example.com/1.jpg", "https://example.com/2.jpg"] } });
  const choice2 = (await screen.findByRole("button", { name: "Use photo 2" })) as HTMLButtonElement;
  expect(choice2.className).toContain("aria-disabled:cursor-not-allowed");
  expect(choice2.className).toContain("aria-disabled:opacity-60");

  choice2.focus();
  await fireEvent.click(choice2);
  expect(choice2.getAttribute("aria-disabled")).toBe("true");
  expect(choice2.disabled).toBe(false);
  expect(document.activeElement).toBe(choice2);

  // Duplicate click while saving choice is ignored.
  await fireEvent.click(choice2);
  expect(setImageFromUrl).toHaveBeenCalledTimes(1);

  // Error path restores focus to the clicked choice button if focus fell to body.
  choice2.blur();
  setReq1.resolve({ error: { message: "Couldn’t save that image." } });
  await vi.waitFor(() => {
    expect(alert.textContent).toBe("Couldn’t save that image.");
    expect(document.activeElement).toBe(choice2);
  });
  expect(choice2.getAttribute("aria-describedby")).toBe(alert.id);

  // Success path closes choices and moves focus to pickTrigger.
  await fireEvent.click(choice2);
  setReq2.resolve({ data: { image_key: "picked-99" } });
  await vi.waitFor(() => {
    expect(screen.queryByRole("button", { name: "Use photo 2" })).toBeNull();
    expect(document.activeElement).toBe(pickBtn);
  });
});

it("guards duplicate photo removal, restores focus on error, and falls back to uploadInput on success when product_url is absent", async () => {
  const req1 = Promise.withResolvers<{ error?: { message: string }; data?: { ok: boolean } }>();
  const req2 = Promise.withResolvers<{ error?: { message: string }; data?: { ok: boolean } }>();
  const removeImage = vi.fn().mockReturnValueOnce(req1.promise).mockReturnValueOnce(req2.promise);
  actions.bags.removeImage = removeImage;

  const { container } = setup(
    bag({ image_key: "images/bags/1-abc.webp" }),
    "/api/bags/1/image?v=images%2Fbags%2F1-abc.webp",
  );

  const alert = photoAlert();
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

  await fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
  const confirmBtn = screen.getByRole("button", { name: "Yes, remove" }) as HTMLButtonElement;
  confirmBtn.focus();
  await fireEvent.click(confirmBtn);

  expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
  expect(confirmBtn.disabled).toBe(false);
  expect(document.activeElement).toBe(confirmBtn);

  // Duplicate click while removing is ignored.
  await fireEvent.click(confirmBtn);
  expect(removeImage).toHaveBeenCalledTimes(1);

  // Error path updates alert, links aria-describedby, and restores focus if dropped to body.
  confirmBtn.blur();
  req1.resolve({ error: { message: "Couldn’t remove photo." } });
  await vi.waitFor(() => {
    expect(alert.textContent).toBe("Couldn’t remove photo.");
    expect(document.activeElement).toBe(confirmBtn);
  });
  expect(confirmBtn.getAttribute("aria-disabled")).toBeNull();
  expect(confirmBtn.getAttribute("aria-describedby")).toBe(alert.id);

  // Success path without pickTrigger restores focus to uploadInput.
  await fireEvent.click(confirmBtn);
  req2.resolve({ data: { ok: true } });
  await vi.waitFor(() => {
    expect(screen.queryByRole("button", { name: "Yes, remove" })).toBeNull();
    expect(document.activeElement).toBe(fileInput);
  });
});
