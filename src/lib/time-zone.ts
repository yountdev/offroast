import { actions } from "./client";

/** Browsers and servers can name one zone two ways, such as Asia/Calcutta and Asia/Kolkata. */
function canonical(zone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

let sending = false;

/** Keeps the account's time zone on the device's, so server-rendered days and reminders follow it. */
export async function followDeviceTimeZone(saved: string | undefined) {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (sending || !saved || !device || canonical(device) === canonical(saved)) return;
  sending = true;
  try {
    await actions.account.setTimeZone({ timeZone: device });
  } catch {
    // A failure waits for the next page.
  } finally {
    sending = false;
  }
}
