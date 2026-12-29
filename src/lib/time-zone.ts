import { actions, refresh } from "./client";
import { saveScroll } from "./toast";
import { hasUnsavedChanges } from "./unsaved";

/** Browsers and servers can name one zone two ways, such as Asia/Calcutta and Asia/Kolkata. */
function canonical(zone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

let sending = false;
let syncedZone: string | undefined;

/** Keeps the account's time zone on the device's, so server-rendered days and reminders follow it. */
export async function followDeviceTimeZone(saved: string | undefined) {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (sending || !saved || !device) return;
  const target = canonical(device);
  if (target === canonical(saved) || target === syncedZone) return;
  const beforeHref = location.href;
  sending = true;
  try {
    const result = await actions.account.setTimeZone({ timeZone: device });
    if (result?.error) return;
    const persisted = result?.data?.timeZone || device;
    syncedZone = canonical(persisted);
    const main = document.getElementById("main-content");
    if (main) main.dataset.timeZone = persisted;
    if (location.href === beforeHref && !hasUnsavedChanges()) {
      saveScroll();
      refresh();
    }
  } catch {
    // A failure waits for the next page.
  } finally {
    sending = false;
  }
}
