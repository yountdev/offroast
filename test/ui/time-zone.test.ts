import { beforeEach, describe, expect, it, vi } from "vitest";
import { followDeviceTimeZone } from "../../src/lib/time-zone";
import { actions } from "../helpers/astro-actions";

const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
const other = device === "Asia/Tokyo" ? "Europe/Paris" : "Asia/Tokyo";

describe("following the device's time zone", () => {
  const setTimeZone = vi.fn().mockResolvedValue({ data: {} });
  beforeEach(() => {
    setTimeZone.mockClear();
    actions.account = { setTimeZone };
  });

  it("saves the device's zone when the account has another", async () => {
    await followDeviceTimeZone(other);
    expect(setTimeZone).toHaveBeenCalledExactlyOnceWith({ timeZone: device });
  });

  it("leaves a matching zone alone", async () => {
    await followDeviceTimeZone(device);
    await followDeviceTimeZone(undefined);
    expect(setTimeZone).not.toHaveBeenCalled();
  });

  it("ignores network errors so the next page can retry", async () => {
    setTimeZone.mockRejectedValueOnce(new TypeError("Load failed"));
    await expect(followDeviceTimeZone(other)).resolves.toBeUndefined();
    await followDeviceTimeZone(other);
    expect(setTimeZone).toHaveBeenCalledTimes(2);
  });
});
