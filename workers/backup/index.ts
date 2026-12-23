import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { render } from "../../src/lib/email/layout";
import { operatorEmail } from "../../src/lib/email/messages";
import { saveEmailLimits } from "../../src/lib/email-quota";
import { inMaintenance } from "../../src/lib/maintenance";
import { dumpKeys, saveDump } from "./dump";
import { readEmailLimits } from "./email-limits";
import { readUsage, watchUsage } from "./usage";

interface BackupEnv {
  BACKUP: Workflow;
  DB: D1Database;
  DUMPS: R2Bucket;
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
}

const emailOwner = (env: BackupEnv, subject: string, text: string) =>
  env.EMAIL.send({ from: { email: env.MAIL_FROM, name: "Off Roast" }, to: env.OWNER_EMAIL, ...render(operatorEmail(subject, text), env.ORIGIN) });

async function checkEmailLimits(env: BackupEnv) {
  if (!env.EMAIL_LIMITS_TOKEN) return console.log("Email limits skipped: EMAIL_LIMITS_TOKEN isn't set");
  try {
    const limits = await readEmailLimits({ accountId: env.ACCOUNT_ID, token: env.EMAIL_LIMITS_TOKEN });
    await saveEmailLimits(env.DB, limits);
    console.log("Email limits", JSON.stringify(limits));
  } catch (error) {
    console.error("Email limits check failed", error instanceof Error ? error.message : "unknown error");
  }
}

const USAGE_CRON = "15 * * * *";

const RETRIES = { retries: { limit: 5, delay: "2 minutes", backoff: "constant" }, timeout: "5 minutes" } as const;

export class BackupWorkflow extends WorkflowEntrypoint<BackupEnv> {
  async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep) {
    const { env } = this;
    const config = { accountId: env.ACCOUNT_ID, databaseId: env.DATABASE_ID, token: env.D1_EXPORT_TOKEN, paused: () => inMaintenance(env) };
    const keys = dumpKeys(new Date(event.timestamp));

    try {
      const saved = await step.do("Save the dump", RETRIES, () => saveDump(config, env.DUMPS, keys));
      console.log(`Dumps written: ${saved.join(", ") || "none, already saved or down for maintenance"}`);
    } catch (error) {
      await step.do("Email the owner", async () => {
        await emailOwner(
          env,
          "Off Roast backup failed",
          `The database backup for ${keys[0]} failed: ${error instanceof Error ? error.message : "unknown error"}\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
        );
      });
      throw error;
    }
  }
}

export default {
  fetch: () => new Response("Not found", { status: 404 }),
  async scheduled(controller, env) {
    // A dump made partway through a restore could bring deleted accounts back later.
    if (inMaintenance(env)) return console.log("Skipped for maintenance", controller.cron);
    if (controller.cron !== USAGE_CRON) {
      await env.BACKUP.create();
      return;
    }
    await checkEmailLimits(env);
    const usage = await watchUsage(
      env.DB,
      () => readUsage({ accountId: env.ACCOUNT_ID, token: env.D1_EXPORT_TOKEN }, controller.scheduledTime),
      (subject, text) => emailOwner(env, subject, text),
    );
    console.log("Usage", JSON.stringify(usage));
  },
} satisfies ExportedHandler<BackupEnv>;
