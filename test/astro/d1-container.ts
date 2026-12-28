import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import type { Session } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";
import { localD1 } from "../helpers/d1";

export type LocalD1 = Awaited<ReturnType<typeof localD1>>;

export interface TestWorkersEnv {
  DB: D1Database;
  BACKUPS: R2Bucket;
  EMAIL: SendEmail;
  ORIGIN: string;
  RP_ID: string;
  SIGN_IN_LIMITER: RateLimit;
  EMAIL_LIMITER: RateLimit;
  VERIFY_LIMITER: RateLimit;
  MAIL_FROM: string;
  APPLE_APP_IDS: string;
}

const noopLimiter: RateLimit = {
  limit: async () => ({ success: true }),
};

const pendingWork: Promise<unknown>[] = [];

/**
 * Mutable `cloudflare:workers` mock object backed by an in-memory Miniflare D1/R2 instance.
 * Wire it in a test file with:
 *   vi.mock("cloudflare:workers", async () => (await import("./d1-container")).cloudflareWorkers);
 */
export const cloudflareWorkers = {
  env: {
    DB: undefined as unknown as D1Database,
    BACKUPS: undefined as unknown as R2Bucket,
    EMAIL: { send: async () => {} } as unknown as SendEmail,
    ORIGIN: "https://offroast.example",
    RP_ID: "localhost",
    SIGN_IN_LIMITER: noopLimiter,
    EMAIL_LIMITER: noopLimiter,
    VERIFY_LIMITER: noopLimiter,
    MAIL_FROM: "app@example.com",
    APPLE_APP_IDS: "TEAM.app",
  } satisfies TestWorkersEnv,
  waitUntil(promise: Promise<unknown>) {
    pendingWork.push(promise);
  },
};

export async function startD1Workers(): Promise<LocalD1> {
  const d1 = await localD1();
  cloudflareWorkers.env.DB = d1.db;
  cloudflareWorkers.env.BACKUPS = d1.bucket;
  return d1;
}

export async function settleWorkersWork(): Promise<void> {
  if (pendingWork.length === 0) return;
  await Promise.all(pendingWork.splice(0));
}

export async function createSvelteContainer(): Promise<AstroContainer> {
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container;
}

export function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return {
    idHash: "test-session-hash",
    userId: OWNER_ID,
    timeZone: "UTC",
    deletingAt: null,
    method: "passkey",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    ...overrides,
  };
}

export interface RenderRouteOptions {
  url: string;
  params?: Record<string, string>;
  session?: Session | null;
  locals?: Record<string, unknown>;
}

export async function renderRoute(
  container: AstroContainer,
  Page: Parameters<AstroContainer["renderToResponse"]>[0],
  options: RenderRouteOptions,
): Promise<Response> {
  const fullUrl = options.url.startsWith("http") ? options.url : `https://offroast.example${options.url}`;
  const session = options.session === undefined ? makeSession() : options.session;
  return container.renderToResponse(Page, {
    request: new Request(fullUrl),
    params: options.params ?? {},
    locals: { session, ...options.locals } as never,
  });
}

export async function renderPage(
  container: AstroContainer,
  modulePath: string,
  options: RenderRouteOptions,
): Promise<Response> {
  const { default: Page } = await import(/* @vite-ignore */ modulePath);
  return renderRoute(container, Page, options);
}
