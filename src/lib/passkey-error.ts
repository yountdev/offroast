export type PasskeyErrorMode = "signIn" | "confirm";

const MESSAGES: Record<PasskeyErrorMode, Record<string, string>> = {
  signIn: {
    AbortError: "Passkey sign-in was interrupted. Try again.",
    SecurityError:
      "Passkeys don’t work on this web address. Open Off Roast at its usual address, or use an email link.",
    InvalidStateError: "That passkey can’t be used here. Try another one, or use an email link.",
    NotSupportedError: "This browser can’t use that passkey. Use an email link instead.",
    ConstraintError: "Your device couldn’t confirm the passkey. Try again, or use an email link.",
    UnknownError: "Your device couldn’t read the passkey. Try again, or use an email link.",
  },
  confirm: {
    AbortError: "Passkey confirmation was interrupted. Try again.",
    SecurityError:
      "Passkeys don’t work on this web address. Open Off Roast at its usual address, or use an email code.",
    InvalidStateError: "That passkey can’t be used here. Try another one, or use an email code.",
    NotSupportedError: "This browser can’t use that passkey. Use an email code instead.",
    ConstraintError: "Your device couldn’t confirm the passkey. Try again, or use an email code.",
    UnknownError: "Your device couldn’t read the passkey. Try again, or use an email code.",
  },
};

const FALLBACK: Record<PasskeyErrorMode, string> = {
  signIn: "Passkey sign-in didn’t work. Try again, or use an email link.",
  confirm: "That passkey didn’t work. Try again, or use an email code.",
};

/** Plain-language message for a failed passkey prompt; empty when the person cancelled it. */
export function passkeyErrorMessage(err: unknown, mode: PasskeyErrorMode = "signIn"): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return "";
  return MESSAGES[mode][name] ?? FALLBACK[mode];
}
