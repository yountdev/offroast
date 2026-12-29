// The JSON API for native apps, at /api/v1. It wraps the same handlers as the web app's actions
// (src/actions/definitions.ts), takes a bearer token instead of the session cookie, and answers plain JSON.
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { z, ZodError } from "astro/zod";
import { definitions, type ActionDef, type DataContext, type QueryDef } from "../../actions/definitions";

import {
  accountOverview,
  confirmEmailChange,
  keepAccount,
  notifyPasskeyChange,
  requestEmailChange,
  scheduleDeletion,
  setTimeZone,
} from "../auth/account";
import { relyingParty } from "../auth/config";
import { randomToken } from "../auth/crypto";
import { passesTurnstile, type SignInLimitKind, TOO_MANY_TRIES, withinSignInLimit } from "../auth/abuse";
import { emailSignIn, redeemLoginCode } from "../auth/email-link";
import { recordEvent } from "../auth/events";
import {
  authenticationOptions,
  listPasskeys,
  registerPasskey,
  registrationOptions,
  verifyPasskey,
} from "../auth/passkeys";
import { signedInRecently } from "../auth/step-up";
import {
  createBearerSession,
  endSessionByHash,
  endUserSession,
  readBearerSession,
  type Session,
} from "../auth/sessions";
import { siteKey } from "../auth/site-key";
import { iso } from "../auth/time";
import { resolveUserForEmail, signupMode } from "../auth/users";
import { readCapped } from "../body";
import { changesSince } from "../db/changes";
import { exportOptionsFrom, exportResponse } from "../db/export";
import { asDbError, DbError } from "../db/errors";
import { getRequestId, hashUserId, logServerError } from "../server-error";
import {
  beforeBagWriteStatements,
  beforeWrite,
  checkBeforeWrite,
  openSignupPause,
  whenEmailWorks,
  type WritePreflightResult,
} from "../limits";
import { notifyNewMember, notifyOperator } from "../notify";
import {
  HEIF_REASON,
  imageBytesUsedQuery,
  isHeif,
  MAX_IMAGE_BYTES,
  readBagImage,
  storeBagImageBytes,
} from "../scrape-image";
import { isIsoDate } from "../../shared/dates";

export const API_PREFIX = "/api/v1";
export const API_VERSION = 1;
/** The client's local date, used as `today` wherever a request doesn't send one. */
export const CLIENT_DATE_HEADER = "x-client-date";

export type ApiEnv = Pick<
  Env,
  | "DB"
  | "BACKUPS"
  | "EMAIL"
  | "ORIGIN"
  | "RP_ID"
  | "MAIL_FROM"
  | "SIGN_IN_LIMITER"
  | "EMAIL_LIMITER"
  | "VERIFY_LIMITER"
  | "APPLE_APP_IDS"
  | "ACTIVITYSMITH_API_KEY"
> &
  TurnstileEnv;

type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "TOO_MANY_REQUESTS"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_SERVER_ERROR";
const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_SERVER_ERROR: 500,
};

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly issues?: unknown,
  ) {
    super(message);
  }
}

interface Call {
  request: Request;
  url: URL;
  params: Record<string, string>;
  env: ApiEnv;
  data: DataContext;
  session: Session | null;
  defer: Defer;
}

/** Runs work after the response is sent (the Worker's waitUntil). */
export type Defer = (work: Promise<unknown>) => void;

type Handler = (call: Call) => Promise<unknown>;
interface Route {
  method: string;
  parts: string[];
  auth: boolean;
  handler: Handler;
}

const routes: Route[] = [];
const on = (method: string, path: string, handler: Handler, auth = true) =>
  routes.push({ method, parts: path.split("/").filter(Boolean), auth, handler });

class Created {
  constructor(readonly body: unknown) {}
}
class NoContent {}

const NUMERIC = /^-?\d+$/;

/** Query values as JSON-ish input: numbers stay numbers, true/false become booleans, repeated keys become arrays. */
function queryInput(url: URL) {
  const out: Record<string, unknown> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const values = url.searchParams
      .getAll(key)
      .map((v) => (NUMERIC.test(v) ? Number(v) : v === "true" ? true : v === "false" ? false : v));
    out[key] = values.length > 1 ? values : values[0];
  }
  return out;
}

const MAX_BODY_BYTES = 64 * 1024;
/** Undoing a merge sends back up to 20,000 bag ids. */
const MAX_UNDO_BYTES = 256 * 1024;

async function bodyInput(request: Request, max = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const body = await readCapped(request, max);
  if (!body) throw new ApiError("PAYLOAD_TOO_LARGE", "That request is too big.");
  const text = new TextDecoder().decode(body);
  if (!text.trim()) return {};
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // fall through
  }
  throw new ApiError("BAD_REQUEST", "Send a JSON object.");
}

async function input(call: Call, extra: Record<string, unknown> = {}, max?: number) {
  const base = ["GET", "HEAD", "DELETE"].includes(call.request.method)
    ? queryInput(call.url)
    : await bodyInput(call.request, max);
  const today = call.request.headers.get(CLIENT_DATE_HEADER);
  return { ...(today && isIsoDate(today) ? { today } : {}), ...base, ...extra };
}

const idParam = (call: Call, name = "id") => {
  const value = call.params[name];
  if (!NUMERIC.test(value) || Number(value) <= 0) throw new ApiError("NOT_FOUND", "Not found.");
  return Number(value);
};

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value);
}

const run = async <S extends z.ZodType, R>(
  def: ActionDef<S, R>,
  call: Call,
  extra: Record<string, unknown> = {},
  max?: number,
) => {
  const value = parse(def.input, await input(call, extra, max));
  if (def.writes) await beforeWrite(call.env.DB, call.data.userId);
  return def.handler(value, call.data);
};
const query = async <R>(def: QueryDef<R>, call: Call) => {
  if (def.writes) await beforeWrite(call.env.DB, call.data.userId);
  return def.handler(undefined, call.data);
};

const webauthn = <T>() =>
  z.custom<T>((v) => typeof v === "object" && v !== null && "id" in v, "Send the passkey response.");
const deviceLabel = z.string().trim().max(80).optional();

async function limitSignIn(call: Call, kind: SignInLimitKind) {
  if (!(await withinSignInLimit(call.env, call.request, kind)))
    throw new ApiError("TOO_MANY_REQUESTS", TOO_MANY_TRIES[kind]);
}

on("GET", "", async () => ({ version: API_VERSION }), false);

on(
  "POST",
  "auth/passkey/options",
  async (call) => {
    await limitSignIn(call, "passkey");
    return authenticationOptions(call.env.DB, relyingParty(call.env as Env, call.request));
  },
  false,
);

on(
  "POST",
  "auth/passkey",
  async (call) => {
    await limitSignIn(call, "verify");
    const { response, device } = parse(
      z.object({ response: webauthn<AuthenticationResponseJSON>(), device: deviceLabel }),
      await bodyInput(call.request),
    );
    const userId = await verifyPasskey(call.env.DB, relyingParty(call.env as Env, call.request), response);
    if (!userId) {
      throw new ApiError("UNAUTHORIZED", "That passkey didn't work. Try again or use email.");
    }
    await recordEvent(call.env.DB, userId, "signin_passkey", device ?? null);
    return new Created(await createBearerSession(call.env.DB, userId, "passkey", device ?? null));
  },
  false,
);

function requireEmailInApps(env: ApiEnv) {
  if (!env.APPLE_APP_IDS) throw new ApiError("NOT_FOUND", "Email sign-in isn't available in apps yet.");
}

/** What an app needs to show its sign-up screen. */
on(
  "GET",
  "auth/signup",
  async ({ env }) => {
    requireEmailInApps(env);
    const pause = await openSignupPause(env.DB);
    return {
      mode: await signupMode(env.DB),
      paused: !!pause,
      paused_until: pause?.until ?? null,
      site_key: siteKey(env as Env) ?? null,
    };
  },
  false,
);

on(
  "POST",
  "auth/email",
  async (call) => {
    requireEmailInApps(call.env);
    await limitSignIn(call, "email");
    const { email, signup, invite, turnstile_token } = parse(
      z.object({
        email: z.string().trim().max(320),
        signup: z.boolean().optional(),
        invite: z.string().trim().max(40).optional(),
        turnstile_token: z.string().max(4096).optional(),
      }),
      await bodyInput(call.request),
    );
    const rp = relyingParty(call.env as Env, call.request);
    if (signup) {
      if (!(await passesTurnstile(call.env.TURNSTILE_SECRET_KEY, turnstile_token, rp))) {
        throw new ApiError("FORBIDDEN", "The spam check didn't go through. Try again.");
      }
      // Decided by the form, never the address, so it can't show who has an account.
      if (await openSignupPause(call.env.DB)) {
        throw new ApiError("SERVICE_UNAVAILABLE", "Sign-ups are paused right now. Try again later.");
      }
    }
    await whenEmailWorks(call.env.DB);
    // Every caller gets a request id, and the lookup and email happen after the response, so nothing reveals who has an account.
    const request = randomToken();
    call.defer(
      emailSignIn(call.env, rp, {
        email,
        invite: signup ? invite || undefined : undefined,
        // Only a sign-up screen shows the terms and passes the spam check.
        newAccounts: signup === true,
        browser: request,
        via: "app",
      }),
    );
    return { request };
  },
  false,
);

on(
  "POST",
  "auth/email/verify",
  async (call) => {
    await limitSignIn(call, "verify");
    const { request, code, device, time_zone } = parse(
      z.object({
        request: z.string().min(20).max(200),
        code: z.string().trim().max(20),
        device: deviceLabel,
        time_zone: z.string().max(60).optional(),
      }),
      await bodyInput(call.request),
    );
    const result = await redeemLoginCode(call.env.DB, code, request);
    const resolved = typeof result === "string" ? null : await resolveUserForEmail(call.env.DB, result, time_zone);
    // One answer for every failure: a wrong code only exists for addresses that got an email.
    if (!resolved) throw new ApiError("UNAUTHORIZED", "That code didn't work. Check it, or ask for a new one.");
    await recordEvent(call.env.DB, resolved.id, "signin_email", device ?? null);
    if (resolved.created) call.defer(notifyNewMember(call.env));
    return new Created(await createBearerSession(call.env.DB, resolved.id, "email", device ?? null));
  },
  false,
);

on("GET", "auth/session", async ({ session }) => ({
  method: session!.method,
  created_at: session!.createdAt,
  expires_at: session!.expiresAt,
}));

on("POST", "auth/signout", async ({ env, session }) => {
  await endSessionByHash(env.DB, session!.idHash);
  return new NoContent();
});

/** Sensitive actions need a token from the last 15 minutes. The app signs in again and retries with the new one. */
function needsRecentSignIn(call: Call) {
  if (!signedInRecently(call.session!)) throw new ApiError("FORBIDDEN", "Sign in again to do that.");
  return call.session!;
}

on("GET", "account", async ({ env, session }) => {
  const { email, timeZone, devices, activity } = await accountOverview(env.DB, session!);
  return {
    email,
    time_zone: timeZone,
    deleting_at: session!.deletingAt ?? null,
    sessions: devices.map((d) => ({
      id: d.id,
      kind: d.kind,
      label: d.label,
      last_used_at: d.lastUsedAt,
      current: d.current,
    })),
    activity,
  };
});
on("PATCH", "account", async (call) => {
  const { time_zone } = parse(z.object({ time_zone: z.string().max(60) }), await bodyInput(call.request));
  return { time_zone: await setTimeZone(call.env.DB, call.session!.userId, time_zone) };
});
on("DELETE", "account", async (call) => {
  const session = needsRecentSignIn(call);
  const { email } = parse(z.object({ email: z.string().trim().max(320) }), await bodyInput(call.request));
  const { deletingAt, notice } = await scheduleDeletion(call.env, session, email);
  call.defer(
    Promise.allSettled([
      notice(),
      notifyOperator(call.env, {
        title: "Account deletion scheduled",
        body: "An account entered the 7-day deletion grace period.",
        redirection: call.env.ORIGIN,
        metadata: { event: "deletion_scheduled", grace_days: 7, source: "api" },
      }),
    ]),
  );
  return { deleting_at: deletingAt };
});
on("POST", "account/keep", async (call) => {
  if (!(await keepAccount(call.env.DB, call.session!.userId)))
    throw new ApiError("NOT_FOUND", "This account isn't being deleted, or it's too late to keep it.");
  call.defer(
    notifyOperator(call.env, {
      title: "Account deletion cancelled",
      body: "A member chose to keep their account.",
      redirection: call.env.ORIGIN,
      metadata: { event: "deletion_cancelled", source: "api" },
    }),
  );
  return new NoContent();
});
on("POST", "account/email", async (call) => {
  const session = needsRecentSignIn(call);
  const { email } = parse(z.object({ email: z.string().trim().max(320) }), await bodyInput(call.request));
  call.defer((await requestEmailChange(call.env, session, email))());
  return new NoContent();
});
on("POST", "account/email/verify", async (call) => {
  const { code } = parse(z.object({ code: z.string().trim().max(20) }), await bodyInput(call.request));
  const { email, notices } = await confirmEmailChange(call.env, call.session!, code);
  call.defer(notices());
  return { email };
});
on("DELETE", "account/sessions/:id", async ({ env, params, session }) => {
  if (!(await endUserSession(env.DB, session!.userId, params.id))) throw new ApiError("NOT_FOUND", "Not found.");
  return new NoContent();
});

on("GET", "auth/passkeys", ({ env, session }) => listPasskeys(env.DB, session!.userId));
on("POST", "auth/passkeys/options", async (call) =>
  registrationOptions(call.env.DB, needsRecentSignIn(call).userId, relyingParty(call.env as Env, call.request)),
);
on("POST", "auth/passkeys", async (call) => {
  needsRecentSignIn(call);
  const { name, response } = parse(
    z.object({ name: z.string().trim().min(1).max(60), response: webauthn<RegistrationResponseJSON>() }),
    await bodyInput(call.request),
  );
  const passkey = await registerPasskey(
    call.env.DB,
    relyingParty(call.env as Env, call.request),
    response,
    name,
    call.session!.userId,
  );
  if (!passkey) throw new ApiError("BAD_REQUEST", "That passkey couldn't be saved. Try again.");
  await recordEvent(call.env.DB, call.session!.userId, "passkey_added", name);
  call.defer(notifyPasskeyChange(call.env, call.session!.userId, "passkey_added"));
  return new Created(passkey);
});

on("POST", "devices", async ({ request, env, session }) => {
  const { token, environment } = parse(
    z.object({
      token: z.string().regex(/^[0-9a-fA-F]{64,200}$/, "Send the APNs device token as hex."),
      environment: z.enum(["sandbox", "production"]),
    }),
    await bodyInput(request),
  );
  const now = iso(Date.now());
  await env.DB.prepare(
    `INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (token) DO UPDATE SET environment = excluded.environment, session_hash = excluded.session_hash, last_seen_at = excluded.last_seen_at`,
  )
    .bind(token.toLowerCase(), environment, session!.idHash, now, now)
    .run();
  return new NoContent();
});

on("DELETE", "devices/:token", async ({ env, params, session }) => {
  await env.DB.prepare(
    "DELETE FROM devices WHERE token = ? AND session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)",
  )
    .bind(params.token.toLowerCase(), session!.userId)
    .run();
  return new NoContent();
});

const { bags, notes, options, stats, settings, pricing } = definitions;

on("GET", "bags", (call) => run(bags.list, call));
on("POST", "bags", async (call) => new Created(await run(bags.create, call)));
on("GET", "bags/:id", (call) => run(bags.get, call, { id: idParam(call) }));
on("PATCH", "bags/:id", (call) => run(bags.update, call, { id: idParam(call) }));
on("DELETE", "bags/:id", async (call) => {
  await run(bags.delete, call, { id: idParam(call) });
  return new NoContent();
});
on("POST", "bags/:id/freeze", (call) => run(bags.freeze, call, { id: idParam(call) }));
on("POST", "bags/:id/thaw", (call) => run(bags.thaw, call, { id: idParam(call) }));
on("PATCH", "freezes/:id", (call) => run(bags.editFreeze, call, { id: idParam(call) }));
on("GET", "deleted-bags", (call) => query(bags.deleted, call));
on("POST", "deleted-bags/:id/restore", async (call) => {
  await run(bags.restore, call, { id: idParam(call) });
  return new NoContent();
});
on("DELETE", "freezes/:id", (call) => run(bags.deleteFreeze, call, { id: idParam(call) }));

on("GET", "bags/:id/notes", (call) => run(notes.list, call, { bag_id: idParam(call) }));
on("POST", "bags/:id/notes", async (call) => new Created(await run(notes.add, call, { bag_id: idParam(call) })));
on("PATCH", "notes/:id", (call) => run(notes.update, call, { id: idParam(call) }));
on("DELETE", "notes/:id", async (call) => {
  await run(notes.delete, call, { id: idParam(call) });
  return new NoContent();
});

on("GET", "bags/:id/image", async (call) => {
  const ifNoneMatch = call.request.headers.get("if-none-match");
  const obj = await readBagImage(
    call.env.BACKUPS,
    call.env.DB,
    call.session!.userId,
    idParam(call),
    ifNoneMatch ? new Headers({ "if-none-match": ifNoneMatch }) : undefined,
  );
  if (!obj) throw new ApiError("NOT_FOUND", "This bag has no photo.");
  // The URL stays the same when the photo changes, so clients revalidate with the ETag every time.
  const headers = { "Cache-Control": "private, no-cache", ETag: obj.httpEtag };
  if (!("body" in obj)) return new Response(null, { status: 304, headers });
  if (ifNoneMatch === obj.httpEtag) {
    await obj.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(obj.body, {
    headers: { ...headers, "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg" },
  });
});

const TOO_BIG = "Image must be under 5 MB.";

/** Raw image bytes, with the image's own Content-Type. Not multipart: form posts without an Origin are refused upstream. */
on("PUT", "bags/:id/image", async (call) => {
  const id = idParam(call);
  const userId = call.session!.userId;
  const [bagResult, modeResult, usesResult, usedResult] = await call.env.DB.batch([
    call.env.DB.prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?").bind(userId, id),
    ...beforeBagWriteStatements(call.env.DB, userId, id),
    imageBytesUsedQuery(call.env.DB, userId, id),
  ]);
  const row = bagResult.results[0] as { image_key: string | null } | undefined;
  if (!row) throw new ApiError("NOT_FOUND", "Bag not found.");
  checkBeforeWrite(modeResult as WritePreflightResult, usesResult as WritePreflightResult);
  const type = call.request.headers.get("content-type") ?? "";
  const bytes = await readCapped(call.request, MAX_IMAGE_BYTES);
  if (!bytes) throw new ApiError("PAYLOAD_TOO_LARGE", TOO_BIG);
  if (isHeif(bytes, type)) throw new ApiError("UNSUPPORTED_MEDIA_TYPE", HEIF_REASON);
  const usedBytes = Number((usedResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const res = await storeBagImageBytes(
    call.env.BACKUPS,
    call.env.DB,
    userId,
    id,
    bytes,
    type,
    row.image_key,
    undefined,
    { usedBytes, defer: call.defer },
  );
  if (!res.ok) {
    const code =
      res.kind === "storage_unavailable"
        ? "SERVICE_UNAVAILABLE"
        : res.kind === "unsupported_media_type"
          ? "UNSUPPORTED_MEDIA_TYPE"
          : "BAD_REQUEST";
    throw new ApiError(code, res.reason);
  }
  return { image_key: res.key };
});
on("DELETE", "bags/:id/image", async (call) => {
  await run(bags.removeImage, call, { id: idParam(call) });
  return new NoContent();
});
on("GET", "bags/:id/image/candidates", (call) => run(bags.listImages, call, { id: idParam(call) }));
on("POST", "bags/:id/image/url", (call) => run(bags.setImageFromUrl, call, { id: idParam(call) }));
on("POST", "bags/:id/image/refresh", (call) => run(bags.refreshImage, call, { id: idParam(call) }));

on("GET", "options", (call) => query(options.list, call));
on("PATCH", "options/:table/:id", (call) => run(options.update, call, { table: call.params.table, id: idParam(call) }));
on("POST", "options/:table/:id/merge", (call) =>
  run(options.merge, call, { table: call.params.table, id: idParam(call) }),
);
on("POST", "options/undo-merge", (call) => run(options.undoMerge, call, {}, MAX_UNDO_BYTES));
on("DELETE", "options/:table/:id", async (call) => {
  await run(options.delete, call, { table: call.params.table, id: idParam(call) });
  return new NoContent();
});

on("GET", "stats", (call) => query(stats.get, call));

on("GET", "settings", (call) => query(settings.get, call));
on("PATCH", "settings", (call) => run(settings.update, call));
on("GET", "settings/rest", (call) => query(settings.rest, call));
on("PATCH", "settings/rest", (call) => run(settings.updateRest, call));
on("POST", "settings/rest/reset", (call) => query(settings.resetRest, call));
on("PUT", "settings/rest/enabled", async (call) => {
  await run(settings.setRestEnabled, call);
  return new NoContent();
});
on("PUT", "roasters/:id/rest", async (call) => {
  await run(settings.setRoasterRest, call, { id: idParam(call) });
  return new NoContent();
});

on("GET", "orders", (call) => query(pricing.orders, call));
on("POST", "orders", async (call) => new Created(await run(pricing.createOrder, call)));
on("GET", "spend", (call) => run(pricing.spend, call));
on("GET", "orders/:id", (call) => run(pricing.getOrder, call, { id: idParam(call) }));
on("PATCH", "orders/:id", async (call) => {
  await run(pricing.updateOrder, call, { id: idParam(call) });
  return new NoContent();
});
on("DELETE", "orders/:id", async (call) => {
  await run(pricing.deleteOrder, call, { id: idParam(call) });
  return new NoContent();
});
on("GET", "subscriptions", (call) => query(pricing.subscriptions, call));
on("POST", "subscriptions", async (call) => new Created(await run(pricing.createSubscription, call)));
on("PATCH", "subscriptions/:id", async (call) => {
  await run(pricing.updateSubscription, call, { id: idParam(call) });
  return new NoContent();
});
on("DELETE", "subscriptions/:id", async (call) => {
  await run(pricing.deleteSubscription, call, { id: idParam(call) });
  return new NoContent();
});

on("GET", "export", (call) => {
  const session = needsRecentSignIn(call);
  const opts = exportOptionsFrom(call.url.searchParams);
  if (typeof opts === "string") throw new ApiError("BAD_REQUEST", opts);
  return exportResponse(call.env.DB, session.userId, session.timeZone, opts);
});

on("GET", "changes", ({ env, url, session }) => changesSince(env.DB, session!.userId, url.searchParams.get("since")));

const WHILE_CLOSING = new Set(["GET account", "POST account/keep", "POST auth/signout"]);

function match(method: string, path: string) {
  const parts = path.split("/").filter(Boolean);
  let methodMismatch = false;
  for (const route of routes) {
    if (route.parts.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = route.parts.every((p, i) => {
      if (!p.startsWith(":")) return p === parts[i];
      try {
        params[p.slice(1)] = decodeURIComponent(parts[i]);
        return true;
      } catch {
        return false;
      }
    });
    if (!ok) continue;
    if (route.method !== method && !(method === "HEAD" && route.method === "GET")) {
      methodMismatch = true;
      continue;
    }
    return { route, params };
  }
  return methodMismatch ? "method" : null;
}

function errorResponse(code: ErrorCode, message: string, issues?: unknown, headers?: HeadersInit) {
  return Response.json({ error: { code, message, ...(issues ? { issues } : {}) } }, { status: STATUS[code], headers });
}

export async function handleApi(
  request: Request,
  env: ApiEnv,
  dataFor: (userId: number, timeZone?: string) => DataContext,
  defer?: Defer,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== API_PREFIX && !url.pathname.startsWith(API_PREFIX + "/"))
    return errorResponse("NOT_FOUND", "Not found.");
  const found = match(request.method, url.pathname.slice(API_PREFIX.length));
  if (found === "method")
    return Response.json({ error: { code: "METHOD_NOT_ALLOWED", message: "Method not allowed." } }, { status: 405 });
  if (!found) return errorResponse("NOT_FOUND", "Not found.");

  let userId: number | null = null;
  try {
    const session = found.route.auth ? await readBearerSession(env.DB, request) : null;
    userId = session?.userId ?? null;
    if (found.route.auth && !session) {
      return errorResponse("UNAUTHORIZED", "Sign in again.", undefined, {
        "WWW-Authenticate": 'Bearer realm="offroast"',
      });
    }
    if (session?.deletingAt && !WHILE_CLOSING.has(`${found.route.method} ${found.route.parts.join("/")}`)) {
      return errorResponse("FORBIDDEN", "This account is being deleted. Keep it to go on using it.");
    }
    const result = await found.route.handler({
      request,
      url,
      params: found.params,
      env,
      get data() {
        const ctx = dataFor(session?.userId ?? 0, session?.timeZone);
        return !ctx.defer && defer ? { ...ctx, defer } : ctx;
      },
      session,
      defer: defer ?? (() => {}),
    });
    if (result instanceof Response) return result;
    if (result instanceof NoContent) return new Response(null, { status: 204 });
    if (result instanceof Created) return Response.json(result.body, { status: 201 });
    return Response.json(result ?? null);
  } catch (thrown) {
    const err = asDbError(thrown);
    if (err instanceof ApiError) return errorResponse(err.code, err.message, err.issues);
    if (err instanceof DbError) return errorResponse(err.code, err.message);
    if (err instanceof ZodError)
      return errorResponse("BAD_REQUEST", err.issues[0]?.message ?? "Invalid input.", err.issues);
    const requestId = getRequestId(request);
    const userHash = await hashUserId(userId);
    logServerError({
      event: "api.error",
      requestId,
      method: request.method,
      pathname: url.pathname,
      error: err,
      userHash,
    });
    return errorResponse("INTERNAL_SERVER_ERROR", "Something went wrong.", undefined, { "X-Request-Id": requestId });
  }
}
