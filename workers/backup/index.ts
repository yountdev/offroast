import "../../src/lib/log-context";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { render } from "../../src/lib/email/layout";
import { operatorEmail } from "../../src/lib/email/messages";
import { saveEmailLimits } from "../../src/lib/email-quota";
import { errorFields, log, runLoggedJob, withLogContext } from "../../src/lib/log";
import { inMaintenance } from "../../src/lib/maintenance";
import { notifyOperator } from "../../src/lib/notify";
import { watchActivity } from "./alerts";
import { dumpKeys, saveDump } from "./dump";
import { readEmailLimits } from "./email-limits";
import { copyOffsite, type OffsiteEnv } from "./offsite";
import { saveRemovals } from "./removals";
import { readUsage, watchUsage } from "./usage";

interface BackupEnv extends OffsiteEnv {
  BACKUP: Workflow;
  EMAIL: SendEmail;
  ACCOUNT_ID: string;
  DATABASE_ID: string;
  OWNER_EMAIL: string;
  MAIL_FROM: string;
  ORIGIN: string;
  MAINTENANCE?: string;
  D1_EXPORT_TOKEN: string;
  /** Reads the email quota. Without it, the app assumes the last known one. */
  EMAIL_LIMITS_TOKEN?: string;
  /** Optional Bark push URL (including device key) for operator alerts. */
  BARK_URL?: string;
}

const EMAIL_LIMITS_STATE_KEY = "email_limits_watchdog";

const emailOwner = async (
  env: BackupEnv,
  subject: string,
  text: string,
  group: "backups" | "usage" | "activity" = "backups",
) => {
  const paragraphs = text.split("\n\n");
  const body = group === "usage" ? paragraphs.slice(0, 2).join("\n\n") : paragraphs[0]!;
  const [mailed] = await Promise.allSettled([
    env.EMAIL.send({
      from: { email: env.MAIL_FROM, name: "Off Roast" },
      to: env.OWNER_EMAIL,
      ...render(operatorEmail(subject, text), env.ORIGIN),
    }),
    notifyOperator(env, {
      title: subject,
      body,
      group,
      level: "timeSensitive",
      url: "https://dash.cloudflare.com",
    }),
  ]);
  if (mailed.status === "rejected") throw mailed.reason;
};

function parseEmailLimitsFailures(value: string | null): number {
  if (!value) return 0;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      Number.isInteger((parsed as Record<string, unknown>).failures) &&
      ((parsed as Record<string, unknown>).failures as number) >= 0
    ) {
      return (parsed as Record<string, number>).failures!;
    }
    log.error("invalid_email_limits_watchdog_state");
  } catch (error) {
    log.error("corrupt_email_limits_watchdog_state", errorFields(error));
  }
  return 0;
}

const saveEmailLimitsFailures = (db: D1Database, failures: number) =>
  db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(EMAIL_LIMITS_STATE_KEY, JSON.stringify({ failures }))
    .run();

/** @internal */
export async function checkEmailLimits(env: BackupEnv): Promise<boolean> {
  if (!env.EMAIL_LIMITS_TOKEN) {
    log.info("backup.email_limits_skipped");
    return false;
  }
  const limits = await readEmailLimits({ accountId: env.ACCOUNT_ID, token: env.EMAIL_LIMITS_TOKEN });
  await saveEmailLimits(env.DB, limits);
  log.info("email_limits", { limits });
  return true;
}

const USAGE_CRON = "15 * * * *";

const RETRIES = { retries: { limit: 5, delay: "2 minutes", backoff: "constant" }, timeout: "5 minutes" } as const;

export class BackupWorkflow extends WorkflowEntrypoint<BackupEnv> {
  async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep) {
    const jobId = event.instanceId || crypto.randomUUID();
    return withLogContext({ worker: "offroast-backup", jobId }, async () => {
      const { env } = this;
      const config = {
        accountId: env.ACCOUNT_ID,
        databaseId: env.DATABASE_ID,
        token: env.D1_EXPORT_TOKEN,
        paused: () => inMaintenance(env),
      };
      const keys = dumpKeys(new Date(event.timestamp));

      let failed: { error: unknown } | undefined;
      try {
        const saved = await runLoggedJob(
          "backup.dump_failed",
          () => step.do("Save the dump", RETRIES, () => saveDump(config, env.DUMPS, keys)),
          { fields: { keys }, extraSecrets: [env.D1_EXPORT_TOKEN] },
        );
        log.info("backup.dumps_written", { keys: saved, count: saved.length });
      } catch (error) {
        failed = { error };
      }

      // After the dump, so a night's list is always newer than its copy. On its own, so neither can stop the other.
      // The app's nightly check notices if lists stop.
      if (!inMaintenance(env)) {
        try {
          const summary = await saveRemovals(env, step);
          log.info("backup.removals_saved", { summary });
        } catch (error) {
          log.error("backup.removals_failed", errorFields(error));
        }
      }

      if (failed) {
        const { error } = failed;
        await step.do("Email the owner", async () => {
          await emailOwner(
            env,
            "Off Roast backup failed",
            `The database backup for ${keys[0]} failed: ${error instanceof Error ? error.message : "unknown error"}\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
            "backups",
          );
        });
        throw error;
      }

      // Maintenance skips the dump, so there may be nothing to copy.
      if (inMaintenance(env)) return;
      const day = new Date(event.timestamp).toISOString().slice(0, 10);
      try {
        const result = await runLoggedJob("backup.offsite_copy_failed", () => copyOffsite(env, step, keys[0]!, day), {
          fields: { dumpKey: keys[0]!, day },
          extraSecrets: [env.B2_UPLOAD_KEY],
        });
        log.info("backup.offsite_copy", { result, dumpKey: keys[0]!, day });
      } catch (error) {
        await step.do("Email the owner about the off-site copy", async () => {
          await emailOwner(
            env,
            "Off Roast's off-site backup failed",
            `This month's copy to Backblaze failed: ${error instanceof Error ? error.message : "unknown error"}\n\nThe nightly database backup in Cloudflare was saved. The off-site copy is tried again tomorrow night with a new one.`,
            "backups",
          );
        });
        throw error;
      }
    });
  }
}

export default {
  fetch: () => new Response("Not found", { status: 404 }),
  async scheduled(controller, env) {
    const jobId = crypto.randomUUID();
    return withLogContext({ worker: "offroast-backup", jobId }, async () => {
      // A dump made partway through a restore could bring deleted accounts back later.
      if (inMaintenance(env)) return log.info("skipped_for_maintenance", { cron: controller.cron });
      if (controller.cron !== USAGE_CRON) {
        await runLoggedJob("backup.workflow_create_failed", () => env.BACKUP.create(), {
          fields: { cron: controller.cron },
        });
        return;
      }
      const [emailResult, usageResult, activityResult] = await Promise.allSettled([
        checkEmailLimits(env),
        runLoggedJob(
          "usage.check_failed",
          () =>
            watchUsage(
              env.DB,
              () => readUsage({ accountId: env.ACCOUNT_ID, token: env.D1_EXPORT_TOKEN }, controller.scheduledTime),
              (subject, text) => emailOwner(env, subject, text, "usage"),
            ),
          { fields: { cron: controller.cron }, extraSecrets: [env.D1_EXPORT_TOKEN] },
        ),
        runLoggedJob(
          "activity.check_failed",
          () =>
            watchActivity(env, controller.scheduledTime, (subject, text) => emailOwner(env, subject, text, "activity")),
          { fields: { cron: controller.cron } },
        ),
      ]);
      if (emailResult.status === "rejected") {
        log.error("email_limits_check_failed", errorFields(emailResult.reason, [env.EMAIL_LIMITS_TOKEN]));
        try {
          const saved = await env.DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
            .bind(EMAIL_LIMITS_STATE_KEY)
            .first<string>("value");
          const failures = parseEmailLimitsFailures(saved) + 1;
          // Three hours in, then once a day.
          if (failures % 24 === 3) {
            await emailOwner(
              env,
              "Off Roast can't check its email quota",
              `The email quota check has failed ${failures} times in a row, so sign-up throttling may rely on stale data.\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
              "usage",
            );
          }
          // Last, so a failed email is sent again an hour later.
          await saveEmailLimitsFailures(env.DB, failures);
        } catch (alertError) {
          log.error("email_limits_failure_tracking_failed", errorFields(alertError));
        }
      } else if (emailResult.value) {
        try {
          await saveEmailLimitsFailures(env.DB, 0);
        } catch (resetError) {
          log.error("email_limits_failure_reset_failed", errorFields(resetError));
        }
      }
      if (usageResult.status === "rejected") throw usageResult.reason;
      log.info("usage", { usage: usageResult.value });
      if (activityResult.status === "rejected") throw activityResult.reason;
    });
  },
} satisfies ExportedHandler<BackupEnv>;
