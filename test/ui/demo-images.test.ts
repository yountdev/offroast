import { expect, it, vi } from "vitest";
import * as Demo from "../../src/demo/Demo.svelte";

// Plain tsc doesn't see module-script exports.
const { revokeScreenImage } = Demo as unknown as {
  revokeScreenImage: (page: { view: string; data: object }) => void;
};

it("revokes demo photo URLs when leaving Bag and Edit bag", () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  revokeScreenImage({ view: "Bag", data: { imgSrc: "blob:bag" } });
  revokeScreenImage({ view: "Edit bag", data: { imgSrc: "blob:edit" } });
  revokeScreenImage({ view: "Edit bag", data: { imgSrc: "/demo-bags/a.webp" } });
  expect(revoke.mock.calls).toEqual([["blob:bag"], ["blob:edit"]]);
  revoke.mockRestore();
});
