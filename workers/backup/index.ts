import "../../src/lib/log-context";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { render } from "../../src/lib/email/layout";
import { operatorEmail } from "../../src/lib/email/messages";
import { saveEmailLimits } from "../../src/lib/email-quota";
import { errorFields, log, withLogContext } from "../../src/lib/log";
import { inMaintenance } from "../../src/lib/maintenance";
import { endLiveActivity, notifyOperator, updateLiveActivity, type AlertMetadata } from "../../src/lib/notify";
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
  /** Optional ActivitySmith API key for operator alerts and Live Activities. */
  ACTIVITYSMITH_API_KEY?: string;
}

const BACKUP_STREAM = "offroast-backup";
const QUOTA_STREAM = "offroast-email-quota";
const QUOTA_ACTIVE_KEY = `live_activity:${QUOTA_STREAM}`;
const EMAIL_LIMITS_STATE_KEY = "email_limits_watchdog";
const NO_RETRY = { retries: { limit: 0, delay: "1 second" } } as const;

const emailOwner = async (
  env: BackupEnv,
  subject: string,
  text: string,
  group: "backups" | "usage" = "backups",
  metadata?: AlertMetadata,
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
      sound: "bell",
      actions: [{ title: "Open Cloudflare", type: "open_url", url: "https://dash.cloudflare.com" }],
      metadata: { category: group, ...metadata },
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
  const quota = limits.quota?.value ?? 0;
  const sent = limits.usage?.sent ?? 0;
  if (quota > 0) {
    const pct = Math.min(100, Math.round((sent / quota) * 100));
    if (pct >= 75 || limits.usage?.over_quota) {
      const started = await updateLiveActivity(
        env,
        QUOTA_STREAM,
        {
          title: "Off Roast Email Quota",
          subtitle: limits.usage?.over_quota ? "Limit reached" : "Sign-ups paused at 75% reserve",
          type: "metrics",
          metrics: [
            { label: "Used", value: pct, unit: "%" },
            { label: "Sent", value: sent },
          ],
        },
        { sent, quota, over_quota: Boolean(limits.usage?.over_quota) },
      );
      if (started) {
        await env.DB.prepare(
          "INSERT INTO settings (user_id, key, value) VALUES (0, ?, '1') ON CONFLICT (user_id, key) DO UPDATE SET value = '1'",
        )
          .bind(QUOTA_ACTIVE_KEY)
          .run();
      }
    } else {
      const active = await env.DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
        .bind(QUOTA_ACTIVE_KEY)
        .first<{ value: string }>();
      if (active) {
        await endLiveActivity(env, QUOTA_STREAM);
        await env.DB.prepare("DELETE FROM settings WHERE user_id = 0 AND key = ?").bind(QUOTA_ACTIVE_KEY).run();
      }
    }
  }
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
      const hasAlerts = "ACTIVITYSMITH_API_KEY" in env && Boolean(env.ACTIVITYSMITH_API_KEY?.trim());
      const reportStep = async (current_step: number, subtitle: string) => {
        if (!hasAlerts) return;
        await step.do(`Notify backup step ${current_step}`, NO_RETRY, () =>
          updateLiveActivity(
            env,
            BACKUP_STREAM,
            {
              title: "Off Roast Backup",
              subtitle,
              type: "segmented_progress",
              current_step,
              number_of_steps: 4,
              color: "orange",
            },
            { dump_key: keys[0]! },
          ),
        );
      };
      const endBackupActivity = async (label: string) => {
        if (!hasAlerts) return;
        await step.do(label, NO_RETRY, () => endLiveActivity(env, BACKUP_STREAM));
      };

      if (!inMaintenance(env)) await reportStep(1, "Exporting D1 database");

      let failed: { error: unknown } | undefined;
      try {
        const saved = await step.do("Save the dump", RETRIES, () => saveDump(config, env.DUMPS, keys));
        log.info("backup.dumps_written", { keys: saved, count: saved.length });
      } catch (error) {
        failed = { error };
      }

      // After the dump, so a night's list is always newer than its copy. On its own, so neither can stop the other.
      // The app's nightly check notices if lists stop.
      if (!inMaintenance(env)) {
        await reportStep(2, "Saving removal list");
        try {
          const summary = await saveRemovals(env, step);
          log.info("backup.removals_saved", { summary });
        } catch (error) {
          log.error("backup.removals_failed", errorFields(error));
        }
      }

      if (failed) {
        const { error } = failed;
        await endBackupActivity("End backup Live Activity after dump failure");
        await step.do("Email the owner", async () => {
          await emailOwner(
            env,
            "Off Roast backup failed",
            `The database backup for ${keys[0]} failed: ${error instanceof Error ? error.message : "unknown error"}\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
            "backups",
            { dump_key: keys[0]!, stage: "d1_dump" },
          );
        });
        throw error;
      }

      // Maintenance skips the dump, so there may be nothing to copy.
      if (inMaintenance(env)) return;
      try {
        await reportStep(3, "Checking off-site copy");
        const day = new Date(event.timestamp).toISOString().slice(0, 10);
        const result = await copyOffsite(env, step, keys[0]!, day);
        log.info("backup.offsite_copy", { result, dumpKey: keys[0]!, day });
        if (hasAlerts) {
          await step.do("Finish backup Live Activity", NO_RETRY, async () => {
            await updateLiveActivity(
              env,
              BACKUP_STREAM,
              {
                title: "Off Roast Backup",
                subtitle: "Backup complete",
                type: "segmented_progress",
                current_step: 4,
                number_of_steps: 4,
                color: "orange",
              },
              { dump_key: keys[0]! },
            );
            await endLiveActivity(env, BACKUP_STREAM);
          });
        }
      } catch (error) {
        await endBackupActivity("End backup Live Activity after off-site failure");
        await step.do("Email the owner about the off-site copy", async () => {
          await emailOwner(
            env,
            "Off Roast's off-site backup failed",
            `This month's copy to Backblaze failed: ${error instanceof Error ? error.message : "unknown error"}\n\nThe nightly database backup in Cloudflare was saved. The off-site copy is tried again tomorrow night with a new one.`,
            "backups",
            { dump_key: keys[0]!, stage: "offsite_copy" },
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
        await env.BACKUP.create();
        return;
      }
      const [emailResult, usageResult] = await Promise.allSettled([
        checkEmailLimits(env),
        watchUsage(
          env.DB,
          () => readUsage({ accountId: env.ACCOUNT_ID, token: env.D1_EXPORT_TOKEN }, controller.scheduledTime),
          (subject, text) => emailOwner(env, subject, text, "usage"),
        ),
      ]);
      if (emailResult.status === "rejected") {
        const reason = emailResult.reason instanceof Error ? emailResult.reason.message : String(emailResult.reason);
        log.error("email_limits_check_failed", { reason });
        try {
          const saved = await env.DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
            .bind(EMAIL_LIMITS_STATE_KEY)
            .first<string>("value");
          const failures = parseEmailLimitsFailures(saved) + 1;
          await saveEmailLimitsFailures(env.DB, failures);
          // Three hours in, then once a day.
          if (failures % 24 === 3) {
            await emailOwner(
              env,
              "Off Roast can't check its email quota",
              `The email quota check has failed ${failures} times in a row, so sign-up throttling may rely on stale data.\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
              "usage",
              { check: "email_limits", failures },
            );
          }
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
    });
  },
} satisfies ExportedHandler<BackupEnv>;
