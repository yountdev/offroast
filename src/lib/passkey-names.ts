import { actions } from "astro:actions";

const DONE_KEY = "passkeys-renamed";

interface UserDetails {
  rpId: string;
  userId: string;
  name: string;
  displayName: string;
}

/**
 * Asks the browser to give this account's saved passkeys their current name, once per sign-in in each tab.
 * Browsers never say whether a passkey was renamed, so nothing here is worth showing or retrying.
 */
export async function renameSavedPasskeys(signedInAt: string | undefined) {
  try {
    const credential = window.PublicKeyCredential as unknown as { signalCurrentUserDetails?: (details: UserDetails) => Promise<void> } | undefined;
    if (!signedInAt || !credential?.signalCurrentUserDetails) return;
    if (sessionStorage.getItem(DONE_KEY) === signedInAt) return;
    // Saved first, so a failure isn't repeated on every page.
    sessionStorage.setItem(DONE_KEY, signedInAt);
    const { data } = await actions.auth.passkeyAccount();
    if (!data) return;
    await credential.signalCurrentUserDetails({ rpId: data.rpId, userId: data.userId, name: data.name, displayName: data.name });
  } catch {
    // The old name still signs in.
  }
}
