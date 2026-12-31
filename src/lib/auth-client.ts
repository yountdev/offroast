import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { queueToast } from "./toast";

export const AUTH_CHANNEL = "offroast-auth";

export function maybeQueuePasskeyToast(suggestPasskey: boolean) {
  if (suggestPasskey && browserSupportsWebAuthn()) {
    queueToast({
      id: "suggest-passkey",
      message: "Signed in",
      description: "Skip the email next time.",
      tone: "default",
      link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
    });
  }
}
