import { NETWORK_ERROR } from "./client";
import { type FocusTarget, restoreFocus } from "./focus";

type Result<T> = { data?: T; error?: { code: string; message: string } };

let ask: (() => Promise<boolean>) | null = null;

/** Reactive passkey availability shared between Passkeys.svelte and ConfirmIdentity.svelte on the account page. */
let passkeyAvailable = $state(false);

export function getHasPasskey(): boolean {
  return passkeyAvailable;
}

export function setHasPasskey(value: boolean) {
  passkeyAvailable = value;
}

function activeOpener(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

function scheduleRestoreFocus(opener: HTMLElement | null, fallback?: FocusTarget) {
  if (!opener && !fallback) return;
  // Wait two microtasks so the caller's continuation clears its busy flag before restoreFocus awaits Svelte tick().
  void Promise.resolve()
    .then(() => Promise.resolve())
    .then(() => restoreFocus(opener, fallback));
}

/** ConfirmIdentity.svelte registers here, so any part of the account page can open it. */
export function registerConfirm(open: () => Promise<boolean>) {
  ask = open;
  return () => {
    ask = null;
  };
}

async function runSafe<R extends Result<unknown>>(run: () => Promise<R>): Promise<R> {
  try {
    return await run();
  } catch {
    return { error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } } as R;
  }
}

/** Runs an action. If the server wants a recent sign-in, asks for one and runs it again. Null means the person backed out. */
export async function withRecentSignIn<R extends Result<unknown>>(
  run: () => Promise<R>,
  fallback?: FocusTarget,
): Promise<R | null> {
  const opener = activeOpener();
  const first = await runSafe(run);
  if (first.error?.code !== "FORBIDDEN" || !ask) return first;
  const returnTo = activeOpener() ?? opener;
  if (!(await ask())) {
    scheduleRestoreFocus(returnTo, fallback);
    return null;
  }
  return runSafe(run);
}
