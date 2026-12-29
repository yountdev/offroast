import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { bindings, defineConfig, triggers } from "cf/config";

/** Production D1. `cf d1` commands take this ID, and they reach the remote database unless given --local. */
export const DATABASE_ID = "d4af1d30-737e-4cf4-a1a3-01da4fb19bf8";

/** Typed as plain strings, so code and tests can compare them with other values. */
const text = (value: string) => bindings.text(value);

const productionEnv = {
  ORIGIN: text("https://coffee.example.com"),
  TURNSTILE_SITE_KEY: text("0x4AAAAAAG7odwoOFSBn5Cll"),
  RP_ID: text("coffee.example.com"),
  MAIL_FROM: text("coffee@example.com"),
  // "1" shows a maintenance page and stops the scheduled jobs. Set it in workers/backup/cloudflare.config.ts too. See docs/restore.md.
  MAINTENANCE: text("0"),
  // "1" checks every night that Backblaze has a recent backup. Set it in workers/backup/cloudflare.config.ts too.
  OFFSITE: text("1"),
  B2_BUCKET_ID: text("9877499bc93aae5fa221041a"),
  B2_CHECK_KEY_ID: text("005879b9aef214a0000000003"),
  DB: bindings.d1({ name: "offroast", id: DATABASE_ID }),
  BACKUPS: bindings.r2({ name: "offroast-backups" }),
  EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["coffee@example.com"] }),
  SIGN_IN_LIMITER: bindings.rateLimit({ namespace: "1001", simple: { limit: 10, period: 60 } }),
  EMAIL_LIMITER: bindings.rateLimit({ namespace: "1002", simple: { limit: 5, period: 60 } }),
  VERIFY_LIMITER: bindings.rateLimit({ namespace: "1003", simple: { limit: 30, period: 60 } }),
  ASSETS: bindings.assets(),
};

// Previews get no data bindings: src/lib/preview.ts serves the sample data only when DB, BACKUPS and EMAIL are absent.
// The cast keeps the generated Env type on the production bindings, which the app code reads.
const previewEnv = { PREVIEW: text("1"), ASSETS: bindings.assets() };

// `cf dev` gives the Worker only declared bindings and lets `.dev.vars` set only secrets, so local
// values like RP_ID=localhost and DEV_BYPASS_AUTH would be dropped. Passing them as text bindings keeps them.
function devVars(): Record<string, ReturnType<typeof text>> {
  const file = join(process.cwd(), ".dev.vars");
  if (!existsSync(file)) return {};
  const vars = parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
  return Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, text(value)]));
}

export default defineConfig(({ isPreview, mode }) => ({
  accountId: "02fc051406d93ebe7589c02d71b524db",
  worker: {
    name: "offroast",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/worker.ts",
    workersDev: false,
    previewUrls: false,
    domains: ["coffee.example.com", { hostname: "beta.coffee.example.com", production: false, previews: true }],
    triggers: isPreview
      ? []
      : [triggers.scheduled({ schedule: "0 8 * * *" }), triggers.scheduled({ schedule: "0 * * * *" })],
    // Stops a runaway request. Real ones stay under 150 ms, and the nightly job grows with the number of accounts.
    limits: { cpuMs: 5000 },
    // Sign-in and invite links carry their codes in the query string.
    observability: { enabled: true, redactQueryString: true },
    env: isPreview
      ? (previewEnv as unknown as typeof productionEnv)
      : mode === "development"
        ? { ...productionEnv, ...devVars() }
        : productionEnv,
  },
}));
