import { handle } from "@astrojs/cloudflare/handler";
import { AASA_PATH, appleAppSiteAssociation } from "./lib/apple-app-site-association";
import { prunePurgeList, purgeAccounts } from "./lib/auth/account";
import { pruneLoginTokens, sendMail } from "./lib/auth/email-link";
import { pruneEvents } from "./lib/auth/events";
import { pruneSessions } from "./lib/auth/sessions";
import { OWNER_ID } from "./lib/auth/users";
import { writeBackup } from "./lib/backup";
import { pruneTombstones } from "./lib/db/changes";
import { purgeDeletedBags } from "./lib/db/trash";
import { operatorEmail } from "./lib/email/messages";
import { pruneCounters } from "./lib/limits";
import { inMaintenance, maintenanceResponse } from "./lib/maintenance";
import { withModulePreloads } from "./lib/module-preloads";
import { notifyOperator } from "./lib/notify";
import { checkOffsite } from "./lib/offsite-check";
import { serveBagImageFast } from "./lib/bag-image-cache";
import { withPageCache } from "./lib/page-cache";
import { apnsConfig } from "./lib/push/apns";
import { sendRestReminders } from "./lib/push/reminders";
import { serverErrorResponse } from "./lib/server-error";

/** Hourly, so everyone gets theirs at 9 AM local time. */
const REMINDER_CRON = "0 * * * *";

async function nightly(env: Env, time: Date) {
  const now = time.getTime();
  const tasks: readonly [string, () => Promise<unknown>][] = [
    [
      "writeBackup",
      async () => {
        const key = await writeBackup(env.DB, env.BACKUPS, time);
        console.log(`Backup written: ${key}`);
      },
    ],
    ["pruneTombstones", () => pruneTombstones(env.DB, now)],
    ["pruneSessions", () => pruneSessions(env.DB, now)],
    ["pruneEvents", () => pruneEvents(env.DB, now)],
    ["pruneLoginTokens", () => pruneLoginTokens(env.DB, now)],
    ["pruneCounters", () => pruneCounters(env.DB, now)],
    ["purgeDeletedBags", () => purgeDeletedBags(env.DB, env.BACKUPS, now)],
    [
      "prunePurgeList+purgeAccounts",
      async () => {
        await prunePurgeList(env.BACKUPS, now);
        const purged = await purgeAccounts(env.DB, env.BACKUPS, now);
        if (purged > 0) {
          await notifyOperator(env, {
            title: "Accounts purged",
            body: `Removed ${purged === 1 ? "1 expired account" : `${purged} expired accounts`} after the 7-day grace period.`,
            metadata: { event: "accounts_purged", accounts_purged: purged },
          });
        }
      },
    ],
  ];
  const settled = await Promise.allSettled(tasks.map(async ([, run]) => run()));
  const failedNames: string[] = [];
  const failed: string[] = [];
  settled.forEach((result, i) => {
    if (result.status === "rejected") {
      const name = tasks[i]![0];
      const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
      console.error("Nightly maintenance task failed", name, message);
      failedNames.push(name);
      failed.push(`${name}: ${message}`);
    }
  });
  if (failed.length) {
    const subject = "Off Roast nightly maintenance failed";
    const summary = `${failedNames.length} of ${tasks.length} nightly maintenance ${failedNames.length === 1 ? "task" : "tasks"} failed: ${failedNames.join(", ")}.`;
    const alerts: Promise<unknown>[] = [
      notifyOperator(env, {
        title: subject,
        body: summary,
        sound: "bell",
        actions: [{ title: "Open Cloudflare", type: "open_url", url: "https://dash.cloudflare.com" }],
        metadata: {
          category: "maintenance",
          failed_count: failedNames.length,
          total_count: tasks.length,
          failed_tasks: failedNames.join(","),
        },
      }),
    ];
    if (env.EMAIL && env.MAIL_FROM) {
      alerts.push(
        env.DB.prepare("SELECT email FROM users WHERE id = ?")
          .bind(OWNER_ID)
          .first<string>("email")
          .then((to) => {
            if (!to) return;
            return sendMail(
              env,
              to,
              operatorEmail(subject, `${summary}\n\nCheck the offroast Worker's logs in Cloudflare.`),
            );
          }),
      );
    }
    const alertResults = await Promise.allSettled(alerts);
    for (const res of alertResults) {
      if (res.status === "rejected") {
        console.error(
          "Nightly maintenance alert failed",
          res.reason instanceof Error ? res.reason.message : String(res.reason),
        );
      }
    }
    throw new Error(`Nightly maintenance failed (${failed.length}/${tasks.length}): ${failed.join("; ")}`);
  }
}

async function reminders(env: Env, time: Date) {
  const config = apnsConfig(env);
  if (!config) return console.log("Rest reminders skipped: APNs isn't configured.");
  const result = await sendRestReminders(env.DB, config, time.getTime());
  console.log("Rest reminders", JSON.stringify(result));
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.pathname === AASA_PATH && (request.method === "GET" || request.method === "HEAD")) {
        return appleAppSiteAssociation(env.APPLE_APP_IDS);
      }
      if (inMaintenance(env)) return maintenanceResponse(request);
      const fastImage = await serveBagImageFast(request, env, ctx);
      if (fastImage) return fastImage;
      return await withPageCache(request, env, ctx, async () =>
        withModulePreloads(await handle(request, env, ctx), env.ASSETS, url.origin),
      );
    } catch (error) {
      return serverErrorResponse(request, error);
    }
  },
  async scheduled(controller, env, ctx) {
    if (inMaintenance(env)) return console.log("Skipped for maintenance", controller.cron);
    const time = new Date(controller.scheduledTime);
    if (controller.cron === REMINDER_CRON) return ctx.waitUntil(reminders(env, time));
    ctx.waitUntil(nightly(env, time));
    // Separate, so neither can stop the other.
    ctx.waitUntil(
      checkOffsite(
        env,
        async (to, subject, text) => {
          const [mailed] = await Promise.allSettled([
            sendMail(env, to, operatorEmail(subject, text)),
            notifyOperator(env, {
              title: subject,
              body: text.split("\n\n")[0]!,
              sound: "bell",
              actions: [{ title: "Open Cloudflare", type: "open_url", url: "https://dash.cloudflare.com" }],
              metadata: { category: "backups", check: "offsite" },
            }),
          ]);
          if (mailed.status === "rejected") throw mailed.reason;
        },
        time.getTime(),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
