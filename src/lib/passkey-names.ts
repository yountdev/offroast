import { actions } from "astro:actions";

/** One entry per account and name, holding a code that means nothing outside this site. */
const RENAMED = "offroast:passkeys-renamed:";
/** The sign-in that last tried in this tab. */
const TRIED = "passkeys-rename-tried";
/** Where this was noted before, by sign-in. Tabs still open from then have already sent the name. */
const SENT_BEFORE = "passkeys-renamed";

interface UserDetails {
  rpId: string;
  userId: string;
  name: string;
  displayName: string;
}

/**
 * Asks the browser to give this account's saved passkeys their current name, once in each browser.
 * macOS shows a notice every time, even if the name is the same. Browsers never say whether a passkey was
 * renamed, so nothing here is worth showing. `code` is only there for accounts with a passkey that needs it.
 */
export async function renameSavedPasskeys(signedInAt: string | undefined, code: string | undefined) {
  try {
    const credential = window.PublicKeyCredential as unknown as
      | { signalCurrentUserDetails?: (details: UserDetails) => Promise<void> }
      | undefined;
    if (!signedInAt || !code || !credential?.signalCurrentUserDetails) return;
    const key = RENAMED + code;
    // Several tabs can open at once. The others skip it.
    await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
      if (!lock || localStorage.getItem(key)) return;
      if (sessionStorage.getItem(SENT_BEFORE) === signedInAt) return localStorage.setItem(key, "1");
      // A failure waits for the next tab or sign-in, not the next page.
      if (sessionStorage.getItem(TRIED) === signedInAt) return;
      sessionStorage.setItem(TRIED, signedInAt);
      const { data } = await actions.auth.passkeyAccount();
      // Another tab may have signed in to a different account since this page loaded.
      if (data?.code !== code) return;
      // Saved first, so a browser that can't remember it never shows the notice.
      localStorage.setItem(key, "1");
      try {
        await credential.signalCurrentUserDetails!({
          rpId: data.rpId,
          userId: data.userId,
          name: data.name,
          displayName: data.name,
        });
      } catch {
        localStorage.removeItem(key);
      }
    });
  } catch {
    // The old name still signs in.
  }
}

/**
 * For when an account is deleted. Clears every account's, since a page has no code once the old passkey is gone.
 * Another account in this browser may send its name once more.
 */
export function forgetPasskeyRenames() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(RENAMED)) localStorage.removeItem(key);
  } catch {}
}
