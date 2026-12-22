import { handle } from "@astrojs/cloudflare/handler";
import { AASA_PATH, appleAppSiteAssociation } from "./lib/apple-app-site-association";
import { pruneEvents } from "./lib/auth/events";
import { writeBackup } from "./lib/backup";
import { pruneTombstones } from "./lib/db/changes";
import { withModulePreloads } from "./lib/module-preloads";
import { apnsConfig } from "./lib/push/apns";
import { sendRestReminders } from "./lib/push/reminders";
import { todayIn } from "./shared/dates";

/** Morning in the home time zone (9 or 10 AM), so reminders don't arrive overnight. */
const REMINDER_CRON = "0 14 * * *";

async function nightly(env: Env, time: Date) {
  const key = await writeBackup(env.DB, env.BACKUPS, time);
  console.log(`Backup written: ${key}`);
  await pruneTombstones(env.DB, time.getTime());
  await pruneEvents(env.DB, time.getTime());
}

async function reminders(env: Env, time: Date) {
  const config = apnsConfig(env);
  if (!config) return console.log("Rest reminders skipped: APNs isn't configured.");
  const result = await sendRestReminders(env.DB, config, todayIn(undefined, time), fetch, time.getTime());
  console.log("Rest reminders", JSON.stringify(result));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === AASA_PATH && (request.method === "GET" || request.method === "HEAD")) {
      return appleAppSiteAssociation(env.APPLE_APP_IDS);
    }
    return withModulePreloads(await handle(request, env, ctx), env.ASSETS, url.origin);
  },
  async scheduled(controller, env, ctx) {
    const time = new Date(controller.scheduledTime);
    ctx.waitUntil(controller.cron === REMINDER_CRON ? reminders(env, time) : nightly(env, time));
  },
} satisfies ExportedHandler<Env>;
