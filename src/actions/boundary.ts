import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import { asDbError, DbError } from "../lib/db/errors";
import { getLogContext } from "../lib/log";
import {
  generateErrorReference,
  getRequestId,
  hashUserId,
  logServerError,
  SERVER_ERROR_MESSAGE,
} from "../lib/server-error";

const safeActions = new WeakSet<object>();

/** Returns whether an exported action was created through `defineSafeAction`. */
/** @internal */
export function isSafeAction(action: unknown): boolean {
  return (typeof action === "object" || typeof action === "function") && action !== null && safeActions.has(action);
}

function resolvePathname(ctx: ActionAPIContext | undefined): string {
  const requestUrl = ctx?.request?.url;
  if (requestUrl) {
    try {
      return new URL(requestUrl).pathname;
    } catch {
      // Fall back to ctx.url or "/" if the request URL cannot be parsed.
    }
  }
  return ctx?.url?.pathname || "/";
}

async function handleActionError(thrown: unknown, ctx: ActionAPIContext | undefined): Promise<never> {
  if (thrown instanceof ActionError) throw thrown;

  const dbErr = asDbError(thrown);
  if (dbErr instanceof DbError) {
    throw new ActionError({ code: dbErr.code, message: dbErr.message });
  }

  const request = ctx?.request;
  const requestId =
    ctx?.locals?.requestId ?? (request ? getRequestId(request) : (getLogContext().requestId ?? crypto.randomUUID()));
  const referenceId = generateErrorReference();
  const userHash = await hashUserId(ctx?.locals?.session?.userId);

  logServerError({
    event: "server.error",
    requestId,
    referenceId,
    userHash,
    method: request?.method ?? "POST",
    pathname: resolvePathname(ctx),
    error: thrown,
  });

  throw new ActionError({
    code: "INTERNAL_SERVER_ERROR",
    message: SERVER_ERROR_MESSAGE,
  });
}

/**
 * Wraps Astro's `defineAction` with a shared error boundary so expected `ActionError` and `DbError`
 * instances pass through while unexpected failures are logged as `server.error` and sanitized before
 * Astro's `callSafely` catches them.
 */
export const defineSafeAction: typeof defineAction = ((config: Parameters<typeof defineAction>[0]) => {
  const { accept, input, handler } = config;
  const wrapped = defineAction({
    ...(accept !== undefined ? { accept } : {}),
    ...(input !== undefined ? { input } : {}),
    handler: async (parsedInput, ctx) => {
      try {
        return await handler(parsedInput, ctx);
      } catch (thrown) {
        return await handleActionError(thrown, ctx);
      }
    },
  });
  safeActions.add(wrapped);
  return wrapped;
}) as typeof defineAction;
