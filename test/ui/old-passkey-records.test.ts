// @vitest-environment happy-dom
import { expect, test } from "vitest";

test("clears the records the passkey rename left, and nothing else", async () => {
  localStorage.setItem("offroast:passkeys-renamed:0123456789abcdef", "1");
  localStorage.setItem("offroast:kept", "1");
  await import("../../src/scripts/old-passkey-records");
  expect(Object.keys(localStorage)).toEqual(["offroast:kept"]);
});
