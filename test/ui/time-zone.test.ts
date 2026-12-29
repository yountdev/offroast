import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardUnsavedChanges } from "../../src/lib/unsaved";

const mocks = vi.hoisted(() => ({
  setTimeZone: vi.fn(),
  refresh: vi.fn(),
  saveScroll: vi.fn(),
}));

vi.mock("../../src/lib/client", () => ({
  actions: {
    account: {
      setTimeZone: mocks.setTimeZone,
    },
  },
  refresh: mocks.refresh,
}));

vi.mock("../../src/lib/toast", () => ({
  saveScroll: mocks.saveScroll,
}));

const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
const other = device === "Asia/Tokyo" ? "Europe/Paris" : "Asia/Tokyo";

describe("following the device's time zone", () => {
  let followDeviceTimeZone: (saved: string | undefined) => Promise<void>;
  const initialHref = location.href;

  beforeEach(async () => {
    vi.resetModules();
    mocks.setTimeZone.mockReset().mockResolvedValue({ data: { timeZone: device } });
    mocks.refresh.mockReset();
    mocks.saveScroll.mockReset();
    document.body.innerHTML = `<main id="main-content" data-time-zone="${other}"></main>`;
    history.replaceState(null, "", initialHref);
    ({ followDeviceTimeZone } = await import("../../src/lib/time-zone"));
  });

  afterEach(() => {
    document.body.replaceChildren();
    history.replaceState(null, "", initialHref);
  });

  it("saves the device's zone, updates data-time-zone, saves scroll, and refreshes", async () => {
    await followDeviceTimeZone(other);
    expect(mocks.setTimeZone).toHaveBeenCalledExactlyOnceWith({ timeZone: device });
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(device);
    expect(mocks.saveScroll).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.saveScroll.mock.invocationCallOrder[0]).toBeLessThan(mocks.refresh.mock.invocationCallOrder[0]);
  });

  it("leaves a matching zone alone", async () => {
    await followDeviceTimeZone(device);
    await followDeviceTimeZone(undefined);
    expect(mocks.setTimeZone).not.toHaveBeenCalled();
    expect(mocks.saveScroll).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("ignores network errors so the next page can retry", async () => {
    mocks.setTimeZone.mockRejectedValueOnce(new TypeError("Load failed"));
    await expect(followDeviceTimeZone(other)).resolves.toBeUndefined();
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(other);
    expect(mocks.saveScroll).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();

    await followDeviceTimeZone(other);
    expect(mocks.setTimeZone).toHaveBeenCalledTimes(2);
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(device);
    expect(mocks.saveScroll).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("skips refresh and DOM mutation when setTimeZone returns an error object, allowing retry", async () => {
    mocks.setTimeZone.mockResolvedValueOnce({ error: { code: "NETWORK_ERROR", message: "Offline" } });
    await followDeviceTimeZone(other);
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(other);
    expect(mocks.saveScroll).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();

    await followDeviceTimeZone(other);
    expect(mocks.setTimeZone).toHaveBeenCalledTimes(2);
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(device);
    expect(mocks.saveScroll).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("updates data-time-zone but skips refresh when a form has unsaved changes", async () => {
    const release = guardUnsavedChanges(() => true);
    try {
      await followDeviceTimeZone(other);
      expect(mocks.setTimeZone).toHaveBeenCalledExactlyOnceWith({ timeZone: device });
      expect(document.getElementById("main-content")?.dataset.timeZone).toBe(device);
      expect(mocks.saveScroll).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
    } finally {
      release();
    }
  });

  it("skips refresh when the route changes while setTimeZone is in flight", async () => {
    const pending = Promise.withResolvers<{ data: { timeZone: string } }>();
    mocks.setTimeZone.mockReturnValueOnce(pending.promise);

    const run = followDeviceTimeZone(other);
    history.pushState(null, "", "/board");
    pending.resolve({ data: { timeZone: device } });
    await run;

    expect(mocks.setTimeZone).toHaveBeenCalledExactlyOnceWith({ timeZone: device });
    expect(mocks.saveScroll).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("prevents reload loops when a stale response still reports the previous zone", async () => {
    await followDeviceTimeZone(other);
    await followDeviceTimeZone(other);

    expect(mocks.setTimeZone).toHaveBeenCalledTimes(1);
    expect(mocks.saveScroll).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("prevents reload loops when the server returns an alias that does not canonicalize to target", async () => {
    const nonMatchingAlias = "Etc/CustomAlias";
    mocks.setTimeZone.mockResolvedValueOnce({ data: { timeZone: nonMatchingAlias } });

    await followDeviceTimeZone(other);
    expect(document.getElementById("main-content")?.dataset.timeZone).toBe(nonMatchingAlias);

    await followDeviceTimeZone(nonMatchingAlias);
    expect(mocks.setTimeZone).toHaveBeenCalledTimes(1);
    expect(mocks.saveScroll).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});
