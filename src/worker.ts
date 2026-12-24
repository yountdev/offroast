import { handle } from "@astrojs/cloudflare/handler";
import { AASA_PATH, appleAppSiteAssociation } from "./lib/apple-app-site-association";
import { prunePurgeList, purgeAccounts } from "./lib/auth/account";
import { pruneLoginTokens, sendMail } from "./lib/auth/email-link";
import { pruneEvents } from "./lib/auth/events";
import { pruneSessions } from "./lib/auth/sessions";
import { writeBackup } from "./lib/backup";
import { pruneTombstones } from "./lib/db/changes";
import { purgeDeletedBags } from "./lib/db/trash";
import { operatorEmail } from "./lib/email/messages";
import { pruneCounters } from "./lib/limits";
import { inMaintenance, maintenanceResponse } from "./lib/maintenance";
import { withModulePreloads } from "./lib/module-preloads";
import { checkOffsite } from "./lib/offsite-check";
import { withPageCache } from "./lib/page-cache";
import { apnsConfig } from "./lib/push/apns";
import { sendRestReminders } from "./lib/push/reminders";

/** Hourly, so everyone gets theirs at 9 AM local time. */
const REMINDER_CRON = "0 * * * *";

async function nightly(env: Env, time: Date) {
  const key = await writeBackup(env.DB, env.BACKUPS, time);
  console.log(`Backup written: ${key}`);
  await pruneTombstones(env.DB, time.getTime());
  await pruneSessions(env.DB, time.getTime());
  await pruneEvents(env.DB, time.getTime());
  await pruneLoginTokens(env.DB, time.getTime());
  await pruneCounters(env.DB, time.getTime());
  await prunePurgeList(env.BACKUPS, time.getTime());
  await purgeDeletedBags(env.DB, env.BACKUPS, time.getTime());
  await purgeAccounts(env.DB, env.BACKUPS, time.getTime());
}

async function reminders(env: Env, time: Date) {
  const config = apnsConfig(env);
  if (!config) return console.log("Rest reminders skipped: APNs isn't configured.");
  const result = await sendRestReminders(env.DB, config, time.getTime());
  console.log("Rest reminders", JSON.stringify(result));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === AASA_PATH && (request.method === "GET" || request.method === "HEAD")) {
      return appleAppSiteAssociation(env.APPLE_APP_IDS);
    }
    if (inMaintenance(env)) return maintenanceResponse(request);
    return withPageCache(request, env, ctx, async () => withModulePreloads(await handle(request, env, ctx), env.ASSETS, url.origin));
  },
  async scheduled(controller, env, ctx) {
    if (inMaintenance(env)) return console.log("Skipped for maintenance", controller.cron);
    const time = new Date(controller.scheduledTime);
    if (controller.cron === REMINDER_CRON) return ctx.waitUntil(reminders(env, time));
    ctx.waitUntil(nightly(env, time));
    // Separate, so neither can stop the other.
    ctx.waitUntil(checkOffsite(env, (to, subject, text) => sendMail(env, to, operatorEmail(subject, text)), time.getTime()));
  },
} satisfies ExportedHandler<Env>;
