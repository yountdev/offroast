import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { queueToast } from "./toast";

export const AUTH_CHANNEL = "offroast-auth";

export function maybeQueuePasskeyToast(suggestPasskey: boolean, { isNew = false }: { isNew?: boolean } = {}) {
  if (suggestPasskey && browserSupportsWebAuthn()) {
    queueToast({
      id: "suggest-passkey",
      message: isNew ? "Account ready" : "Signed in",
      description: "Skip the email next time.",
      tone: "default",
      link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
    });
  }
}
