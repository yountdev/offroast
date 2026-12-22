import { actions } from "astro:actions";
import { startAuthentication } from "@simplewebauthn/browser";

/** Asks for a passkey again, so the server accepts a sensitive action for the next 15 minutes. */
export async function confirmIdentity(): Promise<boolean> {
  const options = await actions.auth.signInOptions();
  if (options.error) return false;
  const response = await startAuthentication({ optionsJSON: options.data }).catch(() => null);
  return response !== null && !(await actions.auth.confirm({ response })).error;
}
