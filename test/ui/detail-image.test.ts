import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bag } from "../../src/lib/db/bags";
import * as shrinkPhotoMod from "../../src/lib/shrink-photo";
import type { DetailData } from "../../src/views/Detail";
import Detail from "../../src/views/Detail.svelte";
import { actions as rawActions } from "../helpers/astro-actions";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const sampleBag: Bag = {
  id: 1,
  name: "Kamwangi AA",
  state: "sealed",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: "bags/1.jpg",
  region: "Kirinyaga",
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Hydrangea" },
  origin: { id: 1, name: "Kenya" },
  amount_g: 250,
  roast_date: "2026-11-20",
  processing: [{ id: 1, name: "Washed", family: null }],
  varietals: [{ id: 2, name: "Landrace", family: null }],
  tasting_notes: [{ id: 3, name: "Blackcurrant", family: "purple" }],
  freezes: [],
  days_frozen: 0,
  days_rested: 20,
  opened_on: null,
  emptied_on: null,
  rest_at_open: null,
  days_open: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-21 09:00:00",
  updated_at: "2026-11-21 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
};

const detailData = (imgSrc: string | null = "/images/bag.jpg"): DetailData => ({
  bag: sampleBag,
  restConfig: null,
  today: "2026-12-10",
  imgSrc,
  price: null,
  currency: "USD",
  agtron: false,
  roastLevel: true,
  coffeeName: true,
  notes: [],
  timeZone: undefined,
});

describe("Detail image attachment", () => {
  it("immediately marks already-cached loaded images as loaded", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);

    const { container } = render(Detail, { props: { data: detailData() } });
    const figure = container.querySelector("figure");
    expect(figure).not.toBeNull();
    expect(figure?.className).toContain("bg-sunken");
    expect(figure?.className).toContain("border-line");
    expect(figure?.className).toContain("bag-photo-frame");
    expect(figure?.querySelector("img")?.className).toContain("bag-photo");
  });

  it("groups the photo with the rest summary and separates origin from personal notes", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const { container } = render(Detail, { props: { data: detailData() } });
    expect(container.querySelector("figure")?.closest("section")?.textContent).toContain("days rested");
    expect([...container.querySelectorAll("h2")].map((el) => el.textContent?.trim())).toEqual([
      "Coffee",
      "Origin",
      "My notes",
    ]);
    expect(container.querySelector("details")).toBeNull();
  });

  it.each([
    ["uniform", 255, 120, true],
    ["varied", 255, 200, false],
    ["transparent", 0, 120, false],
  ] as const)("checks %s edges before filling the frame", (_, alpha, corner, matched) => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(600);
    const pixels = new Uint8ClampedArray(64 * 64 * 4).fill(120);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = alpha;
    pixels[0] = corner;
    pixels[4 * (32 * 64 + 32)] = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: pixels }),
    } as unknown as CanvasRenderingContext2D);
    const { container } = render(Detail, { props: { data: detailData() } });
    const frame = container.querySelector("figure")!;
    expect(frame.classList.contains("matched")).toBe(matched);
    expect(frame.style.backgroundColor).toBe(matched ? "rgb(120, 120, 120)" : "");
  });

  it("skips edge-color matching in dark mode and toggles on theme changes without reloading", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(600);
    const pixels = new Uint8ClampedArray(64 * 64 * 4).fill(120);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: pixels }),
    } as unknown as CanvasRenderingContext2D);

    const darkMql = Object.assign(new EventTarget(), {
      media: "(prefers-color-scheme: dark)",
      matches: true,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
    });
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        (query === "(prefers-color-scheme: dark)"
          ? darkMql
          : Object.assign(new EventTarget(), {
              media: query,
              matches: false,
              addListener: vi.fn(),
              removeListener: vi.fn(),
              onchange: null,
            })) as unknown as MediaQueryList,
    );

    const { container } = render(Detail, { props: { data: detailData() } });
    const frame = container.querySelector("figure")!;
    expect(frame.classList.contains("matched")).toBe(false);
    expect(frame.style.backgroundColor).toBe("");

    darkMql.matches = false;
    darkMql.dispatchEvent(new Event("change"));
    await tick();

    expect(frame.classList.contains("matched")).toBe(true);
    expect(frame.style.backgroundColor).toBe("rgb(120, 120, 120)");

    darkMql.matches = true;
    darkMql.dispatchEvent(new Event("change"));
    await tick();

    expect(frame.classList.contains("matched")).toBe(false);
    expect(frame.style.backgroundColor).toBe("");
  });

  it("immediately hides already-cached broken images", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container } = render(Detail, { props: { data: detailData() } });
    expect(container.querySelector("figure")).toBeNull();
  });

  it("transitions from loading to loaded when the load event fires", async () => {
    let complete = false;
    let naturalWidth = 0;
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(() => complete);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(() => naturalWidth);

    const { container } = render(Detail, { props: { data: detailData() } });
    const figure = container.querySelector("figure")!;
    const img = figure.querySelector("img")!;
    expect(figure.className).not.toContain("bg-sunken");

    complete = true;
    naturalWidth = 600;
    await fireEvent.load(img);

    expect(figure.className).toContain("bg-sunken");
  });

  it("hides the figure and removes listeners when the error event fires", async () => {
    let complete = false;
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(() => complete);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container } = render(Detail, { props: { data: detailData() } });
    const img = container.querySelector("figure img")!;
    const removeSpy = vi.spyOn(img, "removeEventListener");

    complete = true;
    await fireEvent.error(img);

    expect(container.querySelector("figure")).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith("load", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function));
  });

  it("removes load and error listeners on unmount", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container, unmount } = render(Detail, { props: { data: detailData() } });
    const img = container.querySelector("figure img")!;
    const removeSpy = vi.spyOn(img, "removeEventListener");

    unmount();

    expect(removeSpy).toHaveBeenCalledWith("load", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function));
  });

  it("applies columns when hasDetails is truthy and solo when falsy", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);

    const withDetails = render(Detail, { props: { data: detailData() } });
    const columnsGrid = withDetails.container.querySelector(".columns");
    expect(columnsGrid).not.toBeNull();
    expect(columnsGrid?.classList.contains("solo")).toBe(false);
    expect(columnsGrid?.classList.contains("grid")).toBe(true);
    expect(withDetails.container.querySelector(".solo")).toBeNull();
    withDetails.unmount();

    const minimalBag: Bag = {
      ...sampleBag,
      origin: null,
      region: null,
      producer: null,
      farm: null,
      processing: [],
      varietals: [],
      tasting_notes: [],
      roast_level: null,
      agtron: null,
      rest_days: null,
      product_url: null,
    };
    const withoutDetails = render(Detail, {
      props: { data: { ...detailData(null), bag: minimalBag } },
    });
    const soloGrid = withoutDetails.container.querySelector(".solo");
    expect(soloGrid).not.toBeNull();
    expect(soloGrid?.classList.contains("columns")).toBe(false);
    expect(soloGrid?.classList.contains("grid")).toBe(true);
    expect(withoutDetails.container.querySelector(".columns")).toBeNull();
  });
});

describe("Detail photo lightbox", () => {
  it("renders a visible close button, dismisses on button or backdrop click, and uses a warm espresso backdrop", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);

    const { container } = render(Detail, { props: { data: detailData() } });
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    if (!dialog) return;

    const showModal = vi.fn();
    const close = vi.fn();
    dialog.showModal = showModal;
    dialog.close = close;

    const enlargeButton = container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge bag photo"]');
    expect(enlargeButton).not.toBeNull();
    if (enlargeButton) await fireEvent.click(enlargeButton);
    expect(showModal).toHaveBeenCalledTimes(1);

    const closeButton = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close photo"]');
    const photo = dialog.querySelector<HTMLImageElement>("img");
    expect(closeButton).not.toBeNull();
    expect(photo).not.toBeNull();
    if (!closeButton || !photo) return;

    expect(closeButton.contains(photo)).toBe(false);
    expect(photo.classList.contains("bag-photo-lightbox")).toBe(true);
    expect(photo.classList.contains("rounded-md")).toBe(true);
    expect(closeButton.querySelector('[data-icon="x"]')).not.toBeNull();
    expect(closeButton.className).toContain("min-h-11");
    expect(closeButton.className).toContain("min-w-11");
    expect(closeButton.className).toContain("rounded-md");
    expect(closeButton.className).toContain("border-line");
    expect(closeButton.className).toContain("bg-surface");
    expect(closeButton.className).toContain("text-ink");
    expect(closeButton.className).toContain("shadow-float");

    expect(dialog.className).not.toContain("backdrop:bg-black/70");
    expect(dialog.className).toContain("backdrop:bg-[rgb(20_18_16/0.72)]");

    await fireEvent.click(photo);
    expect(close).not.toHaveBeenCalled();

    await fireEvent.click(dialog);
    expect(close).toHaveBeenCalledTimes(1);

    await fireEvent.click(closeButton);
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe("Detail inline photo recovery bar", () => {
  const recoveryData = (bagOverrides: Partial<Bag> = {}, imgSrc: string | null = null): DetailData => ({
    ...detailData(imgSrc),
    bag: {
      ...sampleBag,
      product_url: "https://www.hydrangea.coffee/products/las-flores-sidra",
      image_key: null,
      image_scrape_error: "No product images found on that page.",
      ...bagOverrides,
    },
  });

  it("renders a compact recovery bar inside the summary card when product_url exists and image_scrape_error is set", () => {
    const { container } = render(Detail, {
      props: { data: recoveryData({ image_scrape_error: "No product images found on that page." }) },
    });

    const bar = container.querySelector("[data-photo-recovery]");
    expect(bar).not.toBeNull();
    expect(bar?.closest("section.summary")).not.toBeNull();
    expect(screen.getByText("Couldn’t fetch a photo from hydrangea.coffee.")).toBeTruthy();
    expect(screen.getByText("No product images found on that page.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry fetch" })).toBeTruthy();
    expect(screen.getByText("Upload photo")).toBeTruthy();
  });

  it("does not render the recovery bar when product_url is null", () => {
    const { container } = render(Detail, {
      props: { data: { ...detailData(null), bag: { ...sampleBag, product_url: null, image_key: null } } },
    });

    expect(container.querySelector("[data-photo-recovery]")).toBeNull();
  });

  it("does not render the recovery bar when image_scrape_error is null and no image has failed", () => {
    const { container } = render(Detail, {
      props: { data: recoveryData({ image_scrape_error: null }, null) },
    });

    expect(container.querySelector("[data-photo-recovery]")).toBeNull();
  });

  it("renders the recovery bar when a bag with product_url fails to load its image even if image_scrape_error is null", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    const { container } = render(Detail, {
      props: { data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null }, "/images/bag.jpg") },
    });

    expect(container.querySelector("figure")).toBeNull();
    expect(container.querySelector("[data-photo-recovery]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry fetch" })).toBeTruthy();
    expect(screen.getByText("Upload photo")).toBeTruthy();
  });

  it("hides Retry fetch in demo mode while keeping Upload photo available", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    const prevPath = location.pathname + location.search + location.hash;
    history.replaceState(null, "", "/demo");
    vi.resetModules();
    let demoCleanup: (() => void) | undefined;
    try {
      const tl = await import("@testing-library/svelte");
      demoCleanup = tl.cleanup;
      const { default: DemoDetail } = await import("../../src/views/Detail.svelte");
      const { container } = tl.render(DemoDetail, {
        props: { data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null }, "/images/bag.jpg") },
      });

      expect(container.querySelector("[data-photo-recovery]")).not.toBeNull();
      expect(tl.screen.queryByRole("button", { name: "Retry fetch" })).toBeNull();
      expect(tl.screen.getByText("Upload photo")).toBeTruthy();
    } finally {
      demoCleanup?.();
      history.replaceState(null, "", prevPath || "/");
      vi.resetModules();
    }
  });

  it("calls actions.bags.refreshImage on Retry fetch and shows either the fetched photo or an inline error", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    const refreshMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Product page returned HTTP 403." } })
      .mockResolvedValueOnce({ data: { image_key: "users/1/images/bags/1-recovered.jpg" } });
    rawActions.bags.refreshImage = refreshMock;

    const { container } = render(Detail, { props: { data: recoveryData() } });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Retry fetch" }));
    await vi.waitFor(() => {
      expect(container.querySelector('[data-photo-recovery] [role="alert"]')?.textContent).toBe(
        "Product page returned HTTP 403.",
      );
    });
    expect(container.querySelector("[data-photo-recovery]")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Retry fetch" }));
    await vi.waitFor(() => {
      expect(container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    const img = container.querySelector<HTMLImageElement>("figure img");
    expect(img?.getAttribute("src")).toBe("/api/bags/1/image?v=users%2F1%2Fimages%2Fbags%2F1-recovered.jpg");
    expect(refreshMock).toHaveBeenCalledTimes(2);
    expect(refreshMock).toHaveBeenCalledWith({ id: 1 });
  });

  it("uploads a photo inline from the recovery bar and replaces the bar with the saved photo", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-upload-1");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ image_key: "users/1/images/bags/1-manual.jpg" }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container, unmount } = render(Detail, { props: { data: recoveryData() } });
      const user = userEvent.setup();

      const input = container.querySelector<HTMLInputElement>('[data-photo-recovery] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "label.jpg", { type: "image/jpeg" });
      await user.upload(input, file);

      await vi.waitFor(() => {
        expect(container.querySelector("[data-photo-recovery]")).toBeNull();
      });
      const img = container.querySelector<HTMLImageElement>("figure img");
      expect(img?.getAttribute("src")).toBe("blob:detail-upload-1");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bags/1/image",
        expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
      );

      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:detail-upload-1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("dismisses the recovery bar via actions.bags.dismissImageError and shows an inline error on failure", async () => {
    const dismissMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Could not save changes." } })
      .mockResolvedValueOnce({ data: { ok: true } });
    rawActions.bags.dismissImageError = dismissMock;

    const { container } = render(Detail, { props: { data: recoveryData() } });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => {
      expect(container.querySelector('[data-photo-recovery] [role="alert"]')?.textContent).toBe(
        "Could not save changes.",
      );
    });
    expect(container.querySelector("[data-photo-recovery]")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => {
      expect(container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    expect(dismissMock).toHaveBeenCalledTimes(2);
    expect(dismissMock).toHaveBeenCalledWith({ id: 1 });
  });

  it("hides the recovery bar locally on Dismiss when image_scrape_error is null and only img load failed", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    const dismissMock = vi.fn().mockResolvedValue({ data: { ok: true } });
    rawActions.bags.dismissImageError = dismissMock;

    const { container } = render(Detail, {
      props: { data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null }, "/images/bag.jpg") },
    });
    const user = userEvent.setup();

    expect(container.querySelector("[data-photo-recovery]")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => {
      expect(container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    expect(dismissMock).not.toHaveBeenCalled();
  });

  it("calls dismissImageError after a failed Retry fetch even when initial image_scrape_error was null", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    const refreshMock = vi.fn().mockResolvedValue({ error: { message: "Product page returned HTTP 403." } });
    const dismissMock = vi.fn().mockResolvedValue({ data: { ok: true } });
    rawActions.bags.refreshImage = refreshMock;
    rawActions.bags.dismissImageError = dismissMock;

    const { container } = render(Detail, {
      props: { data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null }, "/images/bag.jpg") },
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Retry fetch" }));
    await vi.waitFor(() => {
      expect(container.querySelector('[data-photo-recovery] [role="alert"]')?.textContent).toBe(
        "Product page returned HTTP 403.",
      );
    });

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => {
      expect(container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    expect(dismissMock).toHaveBeenCalledTimes(1);
    expect(dismissMock).toHaveBeenCalledWith({ id: 1 });
  });

  it("pre-mounts an empty alert region, updates it in place on retry, upload, and dismiss errors, and preserves focus while blocking duplicate requests", async () => {
    const retryReq = Promise.withResolvers<{ error?: { message: string } }>();
    const dismissReq = Promise.withResolvers<{ error?: { message: string } }>();
    const refreshMock = vi.fn().mockReturnValue(retryReq.promise);
    const dismissMock = vi.fn().mockReturnValue(dismissReq.promise);
    rawActions.bags.refreshImage = refreshMock;
    rawActions.bags.dismissImageError = dismissMock;

    const uploadReq = Promise.withResolvers<Response>();
    const fetchMock = vi.fn().mockReturnValue(uploadReq.promise);
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(Detail, { props: { data: recoveryData() } });
      const user = userEvent.setup();

      const alert = document.getElementById("photo-recovery-error")!;
      expect(alert).not.toBeNull();
      expect(alert.getAttribute("role")).toBe("alert");
      expect(alert.getAttribute("aria-live")).toBe("assertive");
      expect(alert.getAttribute("aria-atomic")).toBe("true");
      expect(alert.classList.contains("block")).toBe(true);
      expect(alert.classList.contains("empty:hidden")).toBe(true);
      expect(alert.textContent).toBe("");

      const retryBtn = screen.getByRole("button", { name: "Retry fetch" }) as HTMLButtonElement;
      const uploadInput = container.querySelector<HTMLInputElement>('[data-photo-recovery] input[type="file"]')!;
      const dismissBtn = screen.getByRole("button", { name: "Dismiss" }) as HTMLButtonElement;
      expect(retryBtn.getAttribute("aria-describedby")).toBeNull();
      expect(uploadInput.getAttribute("aria-describedby")).toBeNull();
      expect(dismissBtn.getAttribute("aria-describedby")).toBeNull();

      // Retry fetch: keeps focus on active button, uses aria-disabled, blocks duplicate requests & file picker.
      retryBtn.focus();
      await user.click(retryBtn);
      expect(document.activeElement).toBe(retryBtn);
      expect(retryBtn.getAttribute("aria-disabled")).toBe("true");
      expect(retryBtn.disabled).toBe(false);
      expect(uploadInput.getAttribute("aria-disabled")).toBe("true");
      expect(uploadInput.disabled).toBe(false);
      expect(dismissBtn.getAttribute("aria-disabled")).toBe("true");
      expect(dismissBtn.disabled).toBe(false);

      await user.click(retryBtn);
      await user.click(dismissBtn);
      const blockedUploadClick = new MouseEvent("click", { bubbles: true, cancelable: true });
      uploadInput.dispatchEvent(blockedUploadClick);
      expect(blockedUploadClick.defaultPrevented).toBe(true);
      expect(refreshMock).toHaveBeenCalledTimes(1);
      expect(dismissMock).not.toHaveBeenCalled();

      retryBtn.focus();
      retryReq.resolve({ error: { message: "Product page returned HTTP 403." } });
      await vi.waitFor(() => {
        expect(alert.textContent).toBe("Product page returned HTTP 403.");
      });
      expect(document.getElementById("photo-recovery-error")).toBe(alert);
      expect(document.activeElement).toBe(retryBtn);
      expect(retryBtn.getAttribute("aria-disabled")).toBeNull();
      expect(retryBtn.getAttribute("aria-describedby")).toBe("photo-recovery-error");
      expect(uploadInput.getAttribute("aria-describedby")).toBe("photo-recovery-error");
      expect(dismissBtn.getAttribute("aria-describedby")).toBe("photo-recovery-error");

      // Upload error: updates same alert node and restores focus to file input if focus dropped to document.body.
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "label.jpg", { type: "image/jpeg" });
      await fireEvent.change(uploadInput, { target: { files: [file] } });
      await vi.waitFor(() => {
        expect(uploadInput.getAttribute("aria-disabled")).toBe("true");
      });
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).toBe(document.body);

      uploadReq.resolve(
        new Response("Upload rejected.", {
          status: 400,
          headers: { "content-type": "text/plain" },
        }),
      );
      await vi.waitFor(() => {
        expect(alert.textContent).toBe("Upload rejected.");
      });
      expect(document.getElementById("photo-recovery-error")).toBe(alert);
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(uploadInput);
      });

      // Dismiss error: keeps focus on Dismiss, blocks duplicate click, and updates same alert node.
      dismissBtn.focus();
      await user.click(dismissBtn);
      expect(document.activeElement).toBe(dismissBtn);
      expect(dismissBtn.getAttribute("aria-disabled")).toBe("true");
      expect(dismissBtn.disabled).toBe(false);
      await user.click(dismissBtn);
      expect(dismissMock).toHaveBeenCalledTimes(1);

      dismissReq.resolve({ error: { message: "Could not save changes." } });
      await vi.waitFor(() => {
        expect(alert.textContent).toBe("Could not save changes.");
      });
      expect(document.getElementById("photo-recovery-error")).toBe(alert);
      expect(document.activeElement).toBe(dismissBtn);
      expect(dismissBtn.getAttribute("aria-disabled")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("moves focus to Enlarge bag photo on successful retry and upload", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-upload-focus");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    // 1. Successful retry moves focus to Enlarge bag photo.
    rawActions.bags.refreshImage = vi
      .fn()
      .mockResolvedValue({ data: { image_key: "users/1/images/bags/1-recovered.jpg" } });
    const first = render(Detail, { props: { data: recoveryData() } });
    const user = userEvent.setup();

    const retryBtn = screen.getByRole("button", { name: "Retry fetch" });
    retryBtn.focus();
    await user.click(retryBtn);
    await vi.waitFor(() => {
      const enlargeBtn = first.container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge bag photo"]');
      expect(enlargeBtn).not.toBeNull();
      expect(document.activeElement).toBe(enlargeBtn);
    });
    first.unmount();

    // 2. Successful upload moves focus to Enlarge bag photo even when file picker leaves focus on document.body.
    const uploadReq = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(uploadReq.promise));
    try {
      const second = render(Detail, { props: { data: recoveryData() } });
      const uploadInput = second.container.querySelector<HTMLInputElement>('[data-photo-recovery] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "label.jpg", { type: "image/jpeg" });
      await fireEvent.change(uploadInput, { target: { files: [file] } });
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).toBe(document.body);

      uploadReq.resolve(Response.json({ image_key: "users/1/images/bags/1-manual.jpg" }));
      await vi.waitFor(() => {
        const enlargeBtn = second.container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge bag photo"]');
        expect(enlargeBtn).not.toBeNull();
        expect(document.activeElement).toBe(enlargeBtn);
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("moves focus to the next focusable control in summary on local and persisted dismiss", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    const user = userEvent.setup();

    // 1. Local dismiss moves focus to the inline Add photo input rendered in place of the recovery bar.
    const localWithDate = render(Detail, {
      props: { data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null }, "/images/bag.jpg") },
    });
    const dismiss1 = screen.getByRole("button", { name: "Dismiss" });
    dismiss1.focus();
    await user.click(dismiss1);
    await vi.waitFor(() => {
      expect(localWithDate.container.querySelector("[data-photo-recovery]")).toBeNull();
      const addPhotoInput = localWithDate.container.querySelector<HTMLInputElement>(
        '[data-photo-upload] input[type="file"]',
      );
      expect(addPhotoInput).not.toBeNull();
      expect(document.activeElement).toBe(addPhotoInput);
    });
    localWithDate.unmount();

    // 2. Local dismiss with an earlier focusable child in summary moves focus to that first focusable child.
    const localNoDate = render(Detail, {
      props: {
        data: recoveryData({ image_key: "bags/1.jpg", image_scrape_error: null, roast_date: null }, "/images/bag.jpg"),
      },
    });
    const addOneLink = screen.getByRole("link", { name: "Add one" });
    const dismiss2 = screen.getByRole("button", { name: "Dismiss" });
    dismiss2.focus();
    await user.click(dismiss2);
    await vi.waitFor(() => {
      expect(localNoDate.container.querySelector("[data-photo-recovery]")).toBeNull();
      expect(document.activeElement).toBe(addOneLink);
    });
    localNoDate.unmount();

    // 3. Persisted dismiss moves focus to the inline Add photo input in summary.
    rawActions.bags.dismissImageError = vi.fn().mockResolvedValue({ data: { ok: true } });
    const persisted = render(Detail, { props: { data: recoveryData() } });
    const dismiss3 = screen.getByRole("button", { name: "Dismiss" });
    dismiss3.focus();
    await user.click(dismiss3);
    await vi.waitFor(() => {
      expect(persisted.container.querySelector("[data-photo-recovery]")).toBeNull();
      const addPhotoInput = persisted.container.querySelector<HTMLInputElement>(
        '[data-photo-upload] input[type="file"]',
      );
      expect(addPhotoInput).not.toBeNull();
      expect(document.activeElement).toBe(addPhotoInput);
    });
  });

  it("does not steal focus when recovery completes in the background after the user moves elsewhere", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-bg-upload");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const user = userEvent.setup();

    // 1. Background retry completion does not steal focus.
    const retryReq = Promise.withResolvers<{ data: { image_key: string } }>();
    rawActions.bags.refreshImage = vi.fn().mockReturnValue(retryReq.promise);
    const retryView = render(Detail, { props: { data: recoveryData() } });
    const retryExternal = retryView.container.querySelector<HTMLElement>('a[href*="hydrangea.coffee"]')!;
    await user.click(screen.getByRole("button", { name: "Retry fetch" }));
    retryExternal.focus();
    expect(document.activeElement).toBe(retryExternal);
    retryReq.resolve({ data: { image_key: "users/1/images/bags/1-bg.jpg" } });
    await vi.waitFor(() => {
      expect(retryView.container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    await tick();
    expect(document.activeElement).toBe(retryExternal);
    retryView.unmount();

    // 2. Background upload completion does not steal focus.
    const uploadReq = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(uploadReq.promise));
    try {
      const uploadView = render(Detail, { props: { data: recoveryData() } });
      const uploadExternal = uploadView.container.querySelector<HTMLElement>('a[href*="hydrangea.coffee"]')!;
      const uploadInput = uploadView.container.querySelector<HTMLInputElement>(
        '[data-photo-recovery] input[type="file"]',
      )!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "label.jpg", { type: "image/jpeg" });
      await fireEvent.change(uploadInput, { target: { files: [file] } });
      uploadExternal.focus();
      expect(document.activeElement).toBe(uploadExternal);
      uploadReq.resolve(Response.json({ image_key: "users/1/images/bags/1-bg-upload.jpg" }));
      await vi.waitFor(() => {
        expect(uploadView.container.querySelector("[data-photo-recovery]")).toBeNull();
      });
      await tick();
      expect(document.activeElement).toBe(uploadExternal);
      uploadView.unmount();
    } finally {
      vi.unstubAllGlobals();
    }

    // 3. Background persisted dismiss completion does not steal focus.
    const dismissReq = Promise.withResolvers<{ data: { ok: boolean } }>();
    rawActions.bags.dismissImageError = vi.fn().mockReturnValue(dismissReq.promise);
    const dismissView = render(Detail, { props: { data: recoveryData() } });
    const dismissExternal = dismissView.container.querySelector<HTMLElement>('a[href*="hydrangea.coffee"]')!;
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    dismissExternal.focus();
    expect(document.activeElement).toBe(dismissExternal);
    dismissReq.resolve({ data: { ok: true } });
    await vi.waitFor(() => {
      expect(dismissView.container.querySelector("[data-photo-recovery]")).toBeNull();
    });
    await tick();
    expect(document.activeElement).toBe(dismissExternal);
  });
});

describe("Detail inline photoless upload and shared validation", () => {
  const photolessData = (bagOverrides: Partial<Bag> = {}): DetailData => ({
    ...detailData(null),
    bag: {
      ...sampleBag,
      product_url: null,
      image_key: null,
      image_scrape_error: null,
      ...bagOverrides,
    },
  });

  it("renders a compact Add photo strip for photoless bags and uploads inline without navigating to edit", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-inline-1");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ image_key: "users/1/images/bags/1-inline.jpg" }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container, unmount } = render(Detail, { props: { data: photolessData() } });
      const user = userEvent.setup();

      const strip = container.querySelector("[data-photo-upload]");
      expect(strip).not.toBeNull();
      expect(strip?.closest("section.summary")).not.toBeNull();
      expect(container.querySelector("[data-photo-recovery]")).toBeNull();
      expect(screen.getByText("No photo yet.")).toBeTruthy();
      expect(screen.getByText("Add photo")).toBeTruthy();

      const input = container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });
      await user.upload(input, file);

      await vi.waitFor(() => {
        expect(container.querySelector("[data-photo-upload]")).toBeNull();
      });
      const img = container.querySelector<HTMLImageElement>("figure img");
      expect(img?.getAttribute("src")).toBe("blob:detail-inline-1");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bags/1/image",
        expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
      );

      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:detail-inline-1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("also shows the Add photo strip when a bag has a product_url but no scrape error (e.g. skipped scrape or demo import)", () => {
    const { container } = render(Detail, {
      props: { data: photolessData({ product_url: "https://roaster.example/coffee", image_scrape_error: null }) },
    });

    expect(container.querySelector("[data-photo-recovery]")).toBeNull();
    expect(container.querySelector("[data-photo-upload]")).not.toBeNull();
    expect(screen.getByText("Add photo")).toBeTruthy();
  });

  it("rejects unsupported file types and files over 5 MB before issuing a network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(Detail, { props: { data: photolessData() } });
      const input = container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;

      const badType = new File(["not an image"], "notes.pdf", { type: "application/pdf" });
      await fireEvent.change(input, { target: { files: [badType] } });
      await vi.waitFor(() => {
        expect(container.querySelector('[data-photo-upload] [role="alert"]')?.textContent).toBe(
          "Choose a JPEG, PNG, WebP, AVIF, or GIF image.",
        );
      });
      expect(fetchMock).not.toHaveBeenCalled();

      const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.gif", { type: "image/gif" });
      await fireEvent.change(input, { target: { files: [oversized] } });
      await vi.waitFor(() => {
        expect(container.querySelector('[data-photo-upload] [role="alert"]')?.textContent).toBe(
          "Choose an image under 5 MB.",
        );
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports local image preparation errors without falling back to NETWORK_ERROR", async () => {
    vi.spyOn(shrinkPhotoMod, "shrinkPhoto").mockRejectedValueOnce(new Error("decode crash"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(Detail, { props: { data: photolessData() } });
      const input = container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "broken.jpg", { type: "image/jpeg" });
      await fireEvent.change(input, { target: { files: [file] } });

      await vi.waitFor(() => {
        expect(container.querySelector('[data-photo-upload] [role="alert"]')?.textContent).toBe(
          "Couldn’t read that image. Try another file.",
        );
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("pre-mounts an empty alert region, exposes busy and error ARIA state, blocks clicks while busy, and retains focus on failure", async () => {
    const firstReq = Promise.withResolvers<Response>();
    const secondReq = Promise.withResolvers<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(Detail, { props: { data: photolessData() } });

      const alert = document.getElementById("photo-upload-error")!;
      expect(alert).not.toBeNull();
      expect(alert.getAttribute("role")).toBe("alert");
      expect(alert.getAttribute("aria-live")).toBe("assertive");
      expect(alert.getAttribute("aria-atomic")).toBe("true");
      expect(alert.classList.contains("block")).toBe(true);
      expect(alert.classList.contains("empty:hidden")).toBe(true);
      expect(alert.textContent).toBe("");

      const input = container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;
      expect(input.disabled).toBe(false);
      expect(input.getAttribute("aria-disabled")).toBeNull();
      expect(input.getAttribute("aria-busy")).toBeNull();
      expect(input.getAttribute("aria-invalid")).toBeNull();
      expect(input.getAttribute("aria-describedby")).toBeNull();

      // Keeps focus on the file input while busy, sets aria-disabled/aria-busy, and blocks duplicate clicks/uploads.
      input.focus();
      expect(document.activeElement).toBe(input);
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });
      await fireEvent.change(input, { target: { files: [file] } });
      await vi.waitFor(() => {
        expect(input.getAttribute("aria-disabled")).toBe("true");
        expect(input.getAttribute("aria-busy")).toBe("true");
      });
      expect(input.disabled).toBe(false);
      expect(document.activeElement).toBe(input);

      const blockedClick = new MouseEvent("click", { bubbles: true, cancelable: true });
      input.dispatchEvent(blockedClick);
      expect(blockedClick.defaultPrevented).toBe(true);

      await fireEvent.change(input, { target: { files: [file] } });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Failure updates the same alert node in place, links via aria-invalid/aria-describedby, and keeps focus on input.
      firstReq.resolve(
        new Response("Upload rejected.", {
          status: 400,
          headers: { "content-type": "text/plain" },
        }),
      );
      await vi.waitFor(() => {
        expect(alert.textContent).toBe("Upload rejected.");
      });
      expect(document.getElementById("photo-upload-error")).toBe(alert);
      expect(input.getAttribute("aria-disabled")).toBeNull();
      expect(input.getAttribute("aria-busy")).toBeNull();
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(input.getAttribute("aria-describedby")).toBe("photo-upload-error");
      expect(document.activeElement).toBe(input);

      // Restores focus to the file input on error if the native file picker dropped focus to document.body.
      await fireEvent.change(input, { target: { files: [file] } });
      await vi.waitFor(() => {
        expect(input.getAttribute("aria-busy")).toBe("true");
      });
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).toBe(document.body);

      secondReq.resolve(
        new Response("Server busy.", {
          status: 503,
          headers: { "content-type": "text/plain" },
        }),
      );
      await vi.waitFor(() => {
        expect(alert.textContent).toBe("Server busy.");
      });
      expect(document.getElementById("photo-upload-error")).toBe(alert);
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(input);
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("moves focus to Enlarge bag photo on inline upload success when focused or blurred to body", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-inline-focus");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    // 1. Input keeps focus throughout upload -> recoveryEl detects it and restores focus to Enlarge bag photo.
    const focusedReq = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(focusedReq.promise));
    try {
      const first = render(Detail, { props: { data: photolessData() } });
      const input = first.container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });

      input.focus();
      await fireEvent.change(input, { target: { files: [file] } });
      await vi.waitFor(() => {
        expect(input.getAttribute("aria-busy")).toBe("true");
      });
      expect(document.activeElement).toBe(input);

      focusedReq.resolve(Response.json({ image_key: "users/1/images/bags/1-inline-focused.jpg" }));
      await vi.waitFor(() => {
        expect(first.container.querySelector("[data-photo-upload]")).toBeNull();
        const enlargeBtn = first.container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge bag photo"]');
        expect(enlargeBtn).not.toBeNull();
        expect(document.activeElement).toBe(enlargeBtn);
      });
      first.unmount();

      // 2. Native file picker drops focus to document.body -> focus still moves to Enlarge bag photo.
      const blurredReq = Promise.withResolvers<Response>();
      vi.stubGlobal("fetch", vi.fn().mockReturnValue(blurredReq.promise));
      const second = render(Detail, { props: { data: photolessData() } });
      const input2 = second.container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;

      await fireEvent.change(input2, { target: { files: [file] } });
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).toBe(document.body);

      blurredReq.resolve(Response.json({ image_key: "users/1/images/bags/1-inline-blurred.jpg" }));
      await vi.waitFor(() => {
        expect(second.container.querySelector("[data-photo-upload]")).toBeNull();
        const enlargeBtn = second.container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge bag photo"]');
        expect(enlargeBtn).not.toBeNull();
        expect(document.activeElement).toBe(enlargeBtn);
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not steal focus when inline upload completes in the background after the user moves elsewhere", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:detail-inline-bg");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const uploadReq = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(uploadReq.promise));
    try {
      const { container } = render(Detail, {
        props: { data: photolessData({ product_url: "https://hydrangea.coffee/products/kamwangi" }) },
      });
      const externalLink = container.querySelector<HTMLElement>('a[href*="hydrangea.coffee"]')!;
      const input = container.querySelector<HTMLInputElement>('[data-photo-upload] input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });

      input.focus();
      await fireEvent.change(input, { target: { files: [file] } });
      externalLink.focus();
      expect(document.activeElement).toBe(externalLink);

      uploadReq.resolve(Response.json({ image_key: "users/1/images/bags/1-inline-bg.jpg" }));
      await vi.waitFor(() => {
        expect(container.querySelector("[data-photo-upload]")).toBeNull();
      });
      await tick();
      expect(document.activeElement).toBe(externalLink);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
