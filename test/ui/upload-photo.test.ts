import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORK_ERROR } from "../../src/lib/client";
import * as shrinkPhotoMod from "../../src/lib/shrink-photo";
import * as toastMod from "../../src/lib/toast";
import { createBagPhotoUploadHandler, createImageWatcher, createObjectUrlOwner } from "../../src/lib/upload-photo";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function createFileEvent(file?: File) {
  const input = document.createElement("input");
  input.type = "file";
  let value = "C:\\fakepath\\photo.jpg";
  Object.defineProperty(input, "value", {
    configurable: true,
    get: () => value,
    set: (next: string) => {
      value = next;
    },
  });
  Object.defineProperty(input, "files", {
    configurable: true,
    value: file ? [file] : [],
  });
  return {
    input,
    event: { currentTarget: input } as unknown as Event,
  };
}

describe("createObjectUrlOwner", () => {
  it("tracks one URL, revokes prior URLs on replace, and revokes idempotently on cleanup", () => {
    let seq = 0;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:owned-${++seq}`);
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const owner = createObjectUrlOwner();
    const firstBlob = new Blob(["one"], { type: "image/jpeg" });
    const secondBlob = new Blob(["two"], { type: "image/jpeg" });

    expect(owner.replace(firstBlob)).toBe("blob:owned-1");
    expect(createUrl).toHaveBeenCalledWith(firstBlob);
    expect(revokeUrl).not.toHaveBeenCalled();

    expect(owner.replace(secondBlob)).toBe("blob:owned-2");
    expect(revokeUrl).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith("blob:owned-1");

    const { revoke } = owner;
    revoke();
    expect(revokeUrl).toHaveBeenCalledTimes(2);
    expect(revokeUrl).toHaveBeenLastCalledWith("blob:owned-2");

    revoke();
    expect(revokeUrl).toHaveBeenCalledTimes(2);
  });
});

describe("createBagPhotoUploadHandler", () => {
  it("returns early without side effects when no file is selected or bagId is null", async () => {
    const setBusy = vi.fn();
    const setError = vi.fn();
    const onUploaded = vi.fn();
    const owner = createObjectUrlOwner();

    const noFileHandler = createBagPhotoUploadHandler({
      getBagId: () => 7,
      objectUrl: owner,
      setBusy,
      setError,
      onUploaded,
    });
    const empty = createFileEvent();
    await noFileHandler(empty.event);
    expect(setBusy).not.toHaveBeenCalled();
    expect(setError).not.toHaveBeenCalled();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(empty.input.value).toBe("C:\\fakepath\\photo.jpg");

    const noBagHandler = createBagPhotoUploadHandler({
      getBagId: () => null,
      objectUrl: owner,
      setBusy,
      setError,
      onUploaded,
    });
    const withFile = createFileEvent(new File(["img"], "bag.jpg", { type: "image/jpeg" }));
    await noBagHandler(withFile.event);
    expect(setBusy).not.toHaveBeenCalled();
    expect(setError).not.toHaveBeenCalled();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(withFile.input.value).toBe("C:\\fakepath\\photo.jpg");
  });

  it("shrinks, uploads, replaces object URL, notifies caller, shows toast, and resets input on success", async () => {
    const picked = new File(["original"], "bag.jpg", { type: "image/jpeg" });
    const shrunk = new File(["shrunk"], "photo", { type: "image/webp" });
    const shrinkSpy = vi.spyOn(shrinkPhotoMod, "shrinkPhoto").mockResolvedValue(shrunk);
    const toastSpy = vi.spyOn(toastMod, "showToast").mockImplementation(() => "");
    let seq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:upload-${++seq}`);
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ image_key: "users/1/bags/7-first.webp" }))
      .mockResolvedValueOnce(Response.json({ image_key: "users/1/bags/7-second.webp" }));
    vi.stubGlobal("fetch", fetchMock);

    const busyStates: boolean[] = [];
    const errors: string[] = [];
    const uploaded: Array<{ previewUrl: string; imageKey: string }> = [];
    const owner = createObjectUrlOwner();
    const handler = createBagPhotoUploadHandler({
      getBagId: () => 7,
      objectUrl: owner,
      setBusy: (busy) => busyStates.push(busy),
      setError: (msg) => errors.push(msg),
      onUploaded: (result) => uploaded.push(result),
    });

    const first = createFileEvent(picked);
    await handler(first.event);

    expect(shrinkSpy).toHaveBeenCalledWith(picked);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/bags/7/image",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );
    expect(busyStates).toEqual([true, false]);
    expect(errors).toEqual([""]);
    expect(uploaded).toEqual([{ previewUrl: "blob:upload-1", imageKey: "users/1/bags/7-first.webp" }]);
    expect(toastSpy).toHaveBeenCalledWith("Photo uploaded.", { tone: "open" });
    expect(first.input.value).toBe("");
    expect(revokeUrl).not.toHaveBeenCalled();

    const second = createFileEvent(picked);
    await handler(second.event);
    expect(uploaded[1]).toEqual({ previewUrl: "blob:upload-2", imageKey: "users/1/bags/7-second.webp" });
    expect(revokeUrl).toHaveBeenCalledWith("blob:upload-1");
    expect(second.input.value).toBe("");
  });

  it("sets server error, skips preview/toast updates, and resets input when upload fails", async () => {
    const picked = new File(["img"], "bag.jpg", { type: "image/jpeg" });
    vi.spyOn(shrinkPhotoMod, "shrinkPhoto").mockResolvedValue(picked);
    const toastSpy = vi.spyOn(toastMod, "showToast").mockImplementation(() => "");
    const createUrl = vi.spyOn(URL, "createObjectURL");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("Image is too large.", { status: 413, headers: { "content-type": "text/plain" } }),
        ),
    );

    const busyStates: boolean[] = [];
    const errors: string[] = [];
    const onUploaded = vi.fn();
    const handler = createBagPhotoUploadHandler({
      getBagId: () => 3,
      objectUrl: createObjectUrlOwner(),
      setBusy: (busy) => busyStates.push(busy),
      setError: (msg) => errors.push(msg),
      onUploaded,
    });

    const { input, event } = createFileEvent(picked);
    await handler(event);

    expect(busyStates).toEqual([true, false]);
    expect(errors).toEqual(["", "Image is too large."]);
    expect(onUploaded).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(toastSpy).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("sets unreadable image error and resets input when shrinkPhoto rejects", async () => {
    const picked = new File(["img"], "bag.jpg", { type: "image/jpeg" });
    vi.spyOn(shrinkPhotoMod, "shrinkPhoto").mockRejectedValue(new Error("boom"));

    const busyStates: boolean[] = [];
    const errors: string[] = [];
    const onUploaded = vi.fn();
    const handler = createBagPhotoUploadHandler({
      getBagId: () => 3,
      objectUrl: createObjectUrlOwner(),
      setBusy: (busy) => busyStates.push(busy),
      setError: (msg) => errors.push(msg),
      onUploaded,
    });

    const { input, event } = createFileEvent(picked);
    await handler(event);

    expect(busyStates).toEqual([true, false]);
    expect(errors).toEqual(["", "Couldn’t read that image. Try another file."]);
    expect(onUploaded).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("sets NETWORK_ERROR and resets input when an unexpected error is thrown", async () => {
    const picked = new File(["img"], "bag.jpg", { type: "image/jpeg" });
    vi.spyOn(shrinkPhotoMod, "shrinkPhoto").mockResolvedValue(picked);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ image_key: "users/1/bags/3.webp" })));
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error("boom");
    });

    const busyStates: boolean[] = [];
    const errors: string[] = [];
    const onUploaded = vi.fn();
    const handler = createBagPhotoUploadHandler({
      getBagId: () => 3,
      objectUrl: createObjectUrlOwner(),
      setBusy: (busy) => busyStates.push(busy),
      setError: (msg) => errors.push(msg),
      onUploaded,
    });

    const { input, event } = createFileEvent(picked);
    await handler(event);

    expect(busyStates).toEqual([true, false]);
    expect(errors).toEqual(["", NETWORK_ERROR]);
    expect(onUploaded).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });
});

describe("createImageWatcher", () => {
  it("sync mode reports cached loaded and broken images immediately and cleans up listeners", () => {
    const statuses: Array<"loaded" | "failed"> = [];
    const watcher = createImageWatcher({
      completeCheck: "sync",
      onStatus: (status) => statuses.push(status),
    });

    const loadedImg = document.createElement("img");
    vi.spyOn(loadedImg, "complete", "get").mockReturnValue(true);
    vi.spyOn(loadedImg, "naturalWidth", "get").mockReturnValue(640);
    const loadedCleanup = watcher(loadedImg);
    expect(statuses).toEqual(["loaded"]);
    loadedCleanup?.();

    const brokenImg = document.createElement("img");
    vi.spyOn(brokenImg, "complete", "get").mockReturnValue(true);
    vi.spyOn(brokenImg, "naturalWidth", "get").mockReturnValue(0);
    const brokenCleanup = watcher(brokenImg);
    expect(statuses).toEqual(["loaded", "failed"]);
    brokenCleanup?.();

    const pendingImg = document.createElement("img");
    vi.spyOn(pendingImg, "complete", "get").mockReturnValue(false);
    const removeSpy = vi.spyOn(pendingImg, "removeEventListener");
    const pendingCleanup = watcher(pendingImg);
    expect(statuses).toEqual(["loaded", "failed"]);

    pendingImg.dispatchEvent(new Event("load"));
    expect(statuses).toEqual(["loaded", "failed", "loaded"]);

    pendingImg.dispatchEvent(new Event("error"));
    expect(statuses).toEqual(["loaded", "failed", "loaded", "failed"]);

    pendingCleanup?.();
    expect(removeSpy).toHaveBeenCalledWith("load", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function));

    pendingImg.dispatchEvent(new Event("load"));
    expect(statuses).toEqual(["loaded", "failed", "loaded", "failed"]);
  });

  it("decode mode detects pre-hydration failures via img.decode() only while connected and active", async () => {
    const statuses: Array<"loaded" | "failed"> = [];
    const watcher = createImageWatcher({
      completeCheck: "decode",
      onStatus: (status) => statuses.push(status),
    });

    const connectedImg = document.createElement("img");
    document.body.appendChild(connectedImg);
    vi.spyOn(connectedImg, "complete", "get").mockReturnValue(true);
    vi.spyOn(connectedImg, "naturalWidth", "get").mockReturnValue(0);
    Object.defineProperty(connectedImg, "decode", {
      configurable: true,
      value: () => Promise.reject(new Error("broken")),
    });
    const cleanupConnected = watcher(connectedImg);
    await vi.waitFor(() => expect(statuses).toEqual(["failed"]));
    cleanupConnected?.();

    const detachedImg = document.createElement("img");
    vi.spyOn(detachedImg, "complete", "get").mockReturnValue(true);
    vi.spyOn(detachedImg, "naturalWidth", "get").mockReturnValue(0);
    let rejectDetached!: (err: Error) => void;
    Object.defineProperty(detachedImg, "decode", {
      configurable: true,
      value: () =>
        new Promise<void>((_, reject) => {
          rejectDetached = reject;
        }),
    });
    const cleanupDetached = watcher(detachedImg);
    rejectDetached(new Error("broken"));
    await Promise.resolve();
    await Promise.resolve();
    expect(statuses).toEqual(["failed"]);
    cleanupDetached?.();

    const tornDownImg = document.createElement("img");
    document.body.appendChild(tornDownImg);
    vi.spyOn(tornDownImg, "complete", "get").mockReturnValue(true);
    vi.spyOn(tornDownImg, "naturalWidth", "get").mockReturnValue(0);
    let rejectTornDown!: (err: Error) => void;
    Object.defineProperty(tornDownImg, "decode", {
      configurable: true,
      value: () =>
        new Promise<void>((_, reject) => {
          rejectTornDown = reject;
        }),
    });
    const cleanupTornDown = watcher(tornDownImg);
    cleanupTornDown?.();
    rejectTornDown(new Error("broken"));
    await Promise.resolve();
    await Promise.resolve();
    expect(statuses).toEqual(["failed"]);
  });
});
