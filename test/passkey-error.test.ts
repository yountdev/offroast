import { describe, expect, it } from "vitest";
import { passkeyErrorMessage } from "../src/lib/passkey-error";

const named = (name: string) => Object.assign(new Error("raw browser text"), { name });

describe("passkeyErrorMessage", () => {
  it("stays quiet when the person cancels", () => {
    expect(passkeyErrorMessage(named("NotAllowedError"))).toBe("");
  });

  it("maps WebAuthn errors to plain sentences", () => {
    for (const name of [
      "SecurityError",
      "InvalidStateError",
      "AbortError",
      "NotSupportedError",
      "UnknownError",
      "TypeError",
    ]) {
      const message = passkeyErrorMessage(named(name));
      expect(message).not.toContain("raw browser text");
      expect(message).toMatch(/\.$/);
    }
    expect(passkeyErrorMessage(named("SecurityError"))).toContain("web address");
  });

  it("handles non-errors", () => {
    expect(passkeyErrorMessage("oops")).toContain("didn’t work");
  });
});
