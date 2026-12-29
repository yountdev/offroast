import type { APIContext, AstroCookies } from "astro";
import type { ActionAPIContext } from "astro:actions";
import { vi } from "vitest";
import type { Session } from "../../src/lib/auth/sessions";
import { OWNER_ID } from "../../src/lib/auth/users";

export class MockActionError extends Error {
  code: string;
  constructor({ code, message }: { code: string; message?: string }) {
    super(message);
    this.name = "ActionError";
    this.code = code;
  }
}

export function mockAstroActions() {
  return {
    defineAction: (action: object) => action,
    ActionError: MockActionError,
  };
}

export function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return {
    idHash: "session-hash",
    userId: OWNER_ID,
    timeZone: "UTC",
    method: "passkey",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
    ...overrides,
  };
}

export function makeStaleSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return makeSession({
    createdAt: new Date(now - 20 * 60_000).toISOString(),
    ...overrides,
  });
}

export function makeActionCookies(initial: Record<string, string> = {}) {
  const jar = new Map<string, string>(Object.entries(initial));
  const deleted = new Set<string>();
  const cookies = {
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => {
      jar.set(name, value);
      deleted.delete(name);
    },
    delete: (name: string) => {
      jar.delete(name);
      deleted.add(name);
    },
  } as unknown as AstroCookies;
  return { cookies, jar, deleted };
}

export interface ActionContextOptions {
  url?: string;
  method?: string;
  headers?: HeadersInit;
  cookies?: Record<string, string>;
  session?: Session | null;
  waitUntil?: ReturnType<typeof vi.fn>;
}

export function makeActionContext(options: ActionContextOptions = {}) {
  const url = new URL(options.url ?? "https://coffee.example.com/_actions/test");
  const headers = new Headers(options.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", "Safari");
  const request = new Request(url, { method: options.method ?? "POST", headers });
  const { cookies, jar, deleted } = makeActionCookies(options.cookies);
  const session = options.session === undefined ? makeSession() : options.session;
  const waitUntil = options.waitUntil ?? vi.fn();

  const ctx = {
    url,
    request,
    cookies,
    locals: { session },
  } as unknown as ActionAPIContext;

  const flushWaitUntil = async () => {
    const calls = waitUntil.mock.calls.splice(0);
    await Promise.all(calls.map(([work]) => work));
  };

  return { ctx, jar, deleted, waitUntil, flushWaitUntil };
}

export interface ApiContextOptions {
  url?: string;
  params?: Record<string, string>;
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  cookies?: Record<string, string>;
  session?: Session | null;
}

export function makeApiContext(options: ApiContextOptions = {}) {
  const url = new URL(options.url ?? "https://coffee.example.com/api/test");
  const request = new Request(url, {
    method: options.method ?? "GET",
    headers: options.headers,
    body: options.body,
  });
  const { cookies, jar, deleted } = makeActionCookies(options.cookies);
  const session = options.session === undefined ? makeSession() : options.session;

  const ctx = {
    url,
    params: options.params ?? {},
    request,
    cookies,
    locals: { session },
  } as unknown as APIContext;

  return { ctx, jar, deleted };
}

type MockedAction<I, O> = {
  input?: { parse: (value: unknown) => I };
  handler: (input: I, ctx: ActionAPIContext) => Promise<O>;
};

export async function callAction<O = unknown, I = unknown>(
  action: unknown,
  input: I,
  ctx: ActionAPIContext,
): Promise<O> {
  const mocked = action as MockedAction<I, O>;
  const parsed = mocked.input ? mocked.input.parse(input) : input;
  return await mocked.handler(parsed, ctx);
}
