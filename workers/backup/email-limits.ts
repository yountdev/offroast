import type { EmailLimits } from "../../src/lib/email-quota";
import { fetchOk } from "../../src/lib/fetch-timeout";

const EMAIL_LIMITS_TIMEOUT_MS = 10_000;
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** Asks Cloudflare how many emails the account can send, and how many it has. */
export async function readEmailLimits(
  config: { accountId: string; token: string },
  request: typeof fetch = fetch,
): Promise<EmailLimits> {
  const res = await fetchOk(
    `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/email/sending/limits`,
    {
      headers: { Authorization: `Bearer ${config.token}` },
      timeoutMs: EMAIL_LIMITS_TIMEOUT_MS,
      request,
    },
    (status) => `The email limits API returned HTTP ${status}`,
  );
  const { result } = (await res.json()) as { result?: Partial<EmailLimits> | null };
  if (!result) throw new Error("The email limits API returned no result");
  const { quota, usage } = result;
  return {
    quota: quota && isCount(quota.value) ? { value: quota.value, unit: quota.unit === "hour" ? "hour" : "day" } : null,
    usage:
      usage && isCount(usage.sent)
        ? {
            sent: usage.sent,
            over_quota: usage.over_quota === true,
            resets_at: usage.resets_at && !Number.isNaN(Date.parse(usage.resets_at)) ? usage.resets_at : null,
          }
        : null,
  };
}
