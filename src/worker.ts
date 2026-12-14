import { handle } from "@astrojs/cloudflare/handler";
import { AASA_PATH, appleAppSiteAssociation } from "./lib/apple-app-site-association";
import { writeBackup } from "./lib/backup";
import { pruneTombstones } from "./lib/db/changes";
import { apnsConfig } from "./lib/push/apns";
import { sendRestReminders } from "./lib/push/reminders";
import { todayIn } from "./shared/dates";

/** Morning in the home time zone (9 or 10 AM), so reminders don't arrive overnight. */
const REMINDER_CRON = "0 14 * * *";

async function nightly(env: Env, time: Date) {
  const key = await writeBackup(env.DB, env.BACKUPS, time);
  console.log(`Backup written: ${key}`);
  await pruneTombstones(env.DB, time.getTime());
}

async function reminders(env: Env, time: Date) {
  const config = apnsConfig(env);
  if (!config) return console.log("Rest reminders skipped: APNs isn't configured.");
  const result = await sendRestReminders(env.DB, config, todayIn(undefined, time), fetch, time.getTime());
  console.log("Rest reminders", JSON.stringify(result));
}

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname === AASA_PATH && (request.method === "GET" || request.method === "HEAD")) {
      return appleAppSiteAssociation(env.APPLE_APP_IDS);
    }
    return handle(request, env, ctx);
  },
  async scheduled(controller, env, ctx) {
    const time = new Date(controller.scheduledTime);
    ctx.waitUntil(controller.cron === REMINDER_CRON ? reminders(env, time) : nightly(env, time));
  },
} satisfies ExportedHandler<Env>;
