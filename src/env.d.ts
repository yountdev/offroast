/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    session: import("./lib/auth/sessions").Session | null;
  }
}

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_FEATURE__: string;
declare const __APP_CHANGELOG__: { date: string; from: [number, number]; to: [number, number]; items: { kind: "feat" | "fix"; text: string; breaking: boolean }[] }[];
declare const __APP_BUILD__: string;
declare const __APP_BUILT_AT__: string;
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
interface Env extends NativeAppEnv {}
declare namespace Cloudflare {
  interface Env extends NativeAppEnv {}
}
