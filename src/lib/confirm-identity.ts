import { writable } from "svelte/store";

type Result<T> = { data?: T; error?: { code: string; message: string } };

let ask: (() => Promise<boolean>) | null = null;

/** Reactive passkey availability shared between Passkeys.svelte and ConfirmIdentity.svelte on the account page. */
export const hasPasskeyStore = writable(false);

export function setHasPasskey(value: boolean) {
  hasPasskeyStore.set(value);
}

/** ConfirmIdentity.svelte registers here, so any part of the account page can open it. */
export function registerConfirm(open: () => Promise<boolean>) {
  ask = open;
  return () => {
    ask = null;
  };
}

/** Runs an action. If the server wants a recent sign-in, asks for one and runs it again. Null means the person backed out. */
export async function withRecentSignIn<R extends Result<unknown>>(run: () => Promise<R>): Promise<R | null> {
  const first = await run();
  if (first.error?.code !== "FORBIDDEN" || !ask) return first;
  return (await ask()) ? run() : null;
}
