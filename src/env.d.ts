/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    session: import("./lib/auth/sessions").Session | null;
    /** Request correlation ID propagated from cf-ray, X-Request-Id, or generated UUID. */
    requestId?: string;
    /** Only set in pull request previews. */
    preview?: import("./lib/preview").PreviewState;
  }
}

declare const __APP_VERSION__: string;
declare const __CSP__: string;
declare const __ANALYTICS_TOKEN__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILD__: string;
declare const __APP_BUILT_AT__: string;
declare const __DEMO_SCHEMA__: string;
declare const __DEMO_PREVIEW__: { pr: string; sha: string } | null;

interface NativeAppEnv {
  /** "TEAMID.bundle.id" entries for the apple-app-site-association file, comma-separated. */
  APPLE_APP_IDS?: string;
  /** APNs auth key (.p8 PEM), its key id, the Apple team id and the app's bundle id. Push is off without all four. */
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_TOPIC?: string;
}
interface TurnstileEnv {
  /** The email form is only checked for bots when the secret is set. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}
interface OffsiteEnv {
  /** Backblaze key that can only list the backups and read their locks. */
  B2_CHECK_KEY?: string;
}
interface NotifyEnv {
  /** Optional ActivitySmith API key for operator push alerts and Live Activities (no member PII). */
  ACTIVITYSMITH_API_KEY?: string;
}
interface Env extends NativeAppEnv, TurnstileEnv, OffsiteEnv, NotifyEnv {}
declare namespace Cloudflare {
  interface Env extends NativeAppEnv, TurnstileEnv, OffsiteEnv, NotifyEnv {}
}
declare module "sql.js/dist/sql-wasm-browser.js" {
  import init from "sql.js";
  export default init;
}
declare module "*.wasm" {
  const value: WebAssembly.Module;
  export default value;
}
