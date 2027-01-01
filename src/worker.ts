import { handle } from "@astrojs/cloudflare/handler";
import "./lib/log-context";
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
import { errorFields, log, resolveRequestId, runLoggedJob, withLogContext, withRequestIdHeader } from "./lib/log";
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
        log.info("backup.written", { key });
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
            group: "accounts",
          });
        }
      },
    ],
  ];
  const settled = await Promise.allSettled(tasks.map(async ([, run]) => run()));
  const failedNames: string[] = [];
  settled.forEach((result, i) => {
    if (result.status === "rejected") {
      const name = tasks[i]![0];
      log.error("nightly.task_failed", { task: name, ...errorFields(result.reason) });
      failedNames.push(name);
    }
  });
  if (failedNames.length) {
    const subject = "Off Roast nightly maintenance failed";
    const summary = `${failedNames.length} of ${tasks.length} nightly maintenance ${failedNames.length === 1 ? "task" : "tasks"} failed: ${failedNames.join(", ")}.`;
    const alerts: Promise<unknown>[] = [
      notifyOperator(env, {
        title: subject,
        body: summary,
        group: "maintenance",
        level: "timeSensitive",
        url: "https://dash.cloudflare.com",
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
        log.error("nightly_maintenance_alert_failed", errorFields(res.reason));
      }
    }
    throw new Error(summary);
  }
}

async function reminders(env: Env, time: Date) {
  const config = apnsConfig(env);
  if (!config) return log.info("reminders.skipped", { reason: "apns_unconfigured" });
  const result = await sendRestReminders(env.DB, config, time.getTime());
  log.info("reminders.completed", result);
}

export default {
  async fetch(request, env, ctx) {
    const requestId = resolveRequestId(request);
    return withLogContext({ worker: "offroast", requestId }, async () => {
      try {
        const url = new URL(request.url);
        if (url.pathname === AASA_PATH && (request.method === "GET" || request.method === "HEAD")) {
          return withRequestIdHeader(appleAppSiteAssociation(env.APPLE_APP_IDS), requestId);
        }
        if (inMaintenance(env)) return withRequestIdHeader(maintenanceResponse(request), requestId);
        const fastImage = await serveBagImageFast(request, env, ctx);
        if (fastImage) return withRequestIdHeader(fastImage, requestId);
        const response = await withPageCache(request, env, ctx, async () =>
          withModulePreloads(await handle(request, env, ctx), env.ASSETS, url.origin),
        );
        return withRequestIdHeader(response, requestId);
      } catch (error) {
        return withRequestIdHeader(serverErrorResponse(request, error), requestId);
      }
    });
  },
  async scheduled(controller, env, ctx) {
    const jobId = crypto.randomUUID();
    return withLogContext({ worker: "offroast", jobId }, () => {
      if (inMaintenance(env)) return log.info("scheduled.skipped", { reason: "maintenance", cron: controller.cron });
      const time = new Date(controller.scheduledTime);
      if (controller.cron === REMINDER_CRON) {
        return ctx.waitUntil(
          runLoggedJob("reminders.failed", () => reminders(env, time), {
            fields: { cron: controller.cron },
            extraSecrets: [env.APNS_KEY],
          }),
        );
      }
      ctx.waitUntil(nightly(env, time));
      // Separate, so neither can stop the other.
      ctx.waitUntil(
        runLoggedJob(
          "offsite.job_failed",
          () =>
            checkOffsite(
              env,
              async (to, subject, text) => {
                const [mailed] = await Promise.allSettled([
                  sendMail(env, to, operatorEmail(subject, text)),
                  notifyOperator(env, {
                    title: subject,
                    body: text.split("\n\n")[0]!,
                    group: "backups",
                    level: "timeSensitive",
                    url: "https://dash.cloudflare.com",
                  }),
                ]);
                if (mailed.status === "rejected") throw mailed.reason;
              },
              time.getTime(),
            ),
          {
            fields: { cron: controller.cron },
            extraSecrets: [env.B2_CHECK_KEY],
          },
        ),
      );
    });
  },
} satisfies ExportedHandler<Env>;
