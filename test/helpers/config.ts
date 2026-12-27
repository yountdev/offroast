import app from "../../cloudflare.config";
import backup from "../../workers/backup/cloudflare.config";

interface Worker {
  compatibilityDate: string;
  env: Record<string, { type: string; value?: string; id?: string; name?: string }>;
  triggers: { type: string; schedule?: string }[];
  observability?: { redactQueryString?: boolean };
}

/** The app Worker as `cf` deploys it, or as a preview. */
export const appConfig = (isPreview = false) => app({ isPreview, mode: undefined }).worker as unknown as Worker;
export const backupConfig = () => backup.worker as unknown as Worker;

/** A text variable's value. */
export const text = (worker: Worker, name: string) => worker.env[name]?.value;
export const crons = (worker: Worker) => worker.triggers.filter((t) => t.type === "scheduled").map((t) => t.schedule);
