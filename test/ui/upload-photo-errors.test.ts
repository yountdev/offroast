import { afterEach, expect, it, vi } from "vitest";
import { uploadBagPhoto } from "../../src/lib/upload-photo";

afterEach(() => vi.unstubAllGlobals());

it("shows the message from a JSON error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        { error: { code: "ACCOUNT_DELETING", message: "This account is being deleted." } },
        { status: 403 },
      ),
    ),
  );

  await expect(uploadBagPhoto(1, new File(["x"], "a.jpg", { type: "image/jpeg" }))).resolves.toEqual({
    ok: false,
    error: "This account is being deleted.",
  });
});
