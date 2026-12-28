import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import { z } from "astro/zod";
import { env, waitUntil } from "cloudflare:workers";
import {
  confirmEmailChange,
  keepAccount,
  requestEmailChange,
  scheduleDeletion,
  setTimeZone,
} from "../lib/auth/account";
import { clearSessionCookie, endUserSession } from "../lib/auth/sessions";
import { signedInRecently } from "../lib/auth/step-up";
import { importDemoBags } from "../lib/db/demo-import";
import { asDbError, DbError } from "../lib/db/errors";
import { exportSummary } from "../lib/db/export";
import { beforeWrite } from "../lib/limits";
import { notifyOperator } from "../lib/notify";
import { demoBags } from "../shared/demo-bags";

/**
 * A borrowed or stolen session can't change how the account is signed in to.
 * The page answers FORBIDDEN by asking for a passkey or an emailed code, then trying again.
 */
export function needsRecentSignIn(ctx: ActionAPIContext) {
  const session = ctx.locals.session!;
  if (!signedInRecently(session)) throw new ActionError({ code: "FORBIDDEN", message: "Confirm it's you first." });
  return session;
}

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (thrown) {
    const err = asDbError(thrown);
    if (err instanceof DbError) throw new ActionError({ code: err.code, message: err.message });
    throw err;
  }
}

export const account = {
  /** Whether a download that needs a recent sign-in would work right now. */
  checkRecent: defineAction({
    handler: async (_input, ctx) => {
      needsRecentSignIn(ctx);
      return { ok: true };
    },
  }),

  /** Aggregated bag buckets and section counts for the custom export builder. */
  exportSummary: defineAction({
    handler: (_input, ctx) => run(() => exportSummary(env.DB, ctx.locals.session!.userId)),
  }),

  /** Brings along the bags someone added in the demo, skipping any already in the account. */
  importDemoBags: defineAction({
    input: z.object({ bags: demoBags }),
    handler: ({ bags }, ctx) =>
      run(async () => {
        const { userId } = ctx.locals.session!;
        await beforeWrite(env.DB, userId);
        return { bags: await importDemoBags(env.DB, userId, bags) };
      }),
  }),

  setTimeZone: defineAction({
    input: z.object({ timeZone: z.string().max(60) }),
    handler: ({ timeZone }, ctx) =>
      run(async () => ({ timeZone: await setTimeZone(env.DB, ctx.locals.session!.userId, timeZone) })),
  }),

  requestEmailChange: defineAction({
    input: z.object({ email: z.string().trim().max(320) }),
    handler: ({ email }, ctx) => {
      const session = needsRecentSignIn(ctx);
      return run(async () => {
        waitUntil((await requestEmailChange(env, session, email))());
        return { ok: true };
      });
    },
  }),

  confirmEmailChange: defineAction({
    input: z.object({ code: z.string().trim().max(20) }),
    handler: ({ code }, ctx) =>
      run(async () => {
        const { email, notices } = await confirmEmailChange(env, ctx.locals.session!, code);
        waitUntil(notices());
        return { email };
      }),
  }),

  endSession: defineAction({
    input: z.object({ id: z.string().max(100) }),
    handler: async ({ id }, ctx) => {
      if (!(await endUserSession(env.DB, ctx.locals.session!.userId, id)))
        throw new ActionError({ code: "NOT_FOUND", message: "That device is already signed out." });
      return { ok: true };
    },
  }),

  delete: defineAction({
    input: z.object({ email: z.string().trim().max(320) }),
    handler: ({ email }, ctx) => {
      const session = needsRecentSignIn(ctx);
      return run(async () => {
        const { deletingAt, timeZone, notice } = await scheduleDeletion(env, session, email);
        clearSessionCookie(ctx.cookies);
        waitUntil(
          Promise.allSettled([
            notice(),
            notifyOperator(env, {
              title: "Account deletion scheduled",
              body: "An account entered the 7-day deletion grace period.",
              redirection: env.ORIGIN,
              metadata: { event: "deletion_scheduled", grace_days: 7, source: "web" },
            }),
          ]),
        );
        return { deletingAt, timeZone };
      });
    },
  }),

  keep: defineAction({
    accept: "form",
    handler: async (_input, ctx) => {
      if (!(await keepAccount(env.DB, ctx.locals.session!.userId)))
        throw new ActionError({ code: "NOT_FOUND", message: "It's too late to keep this account." });
      waitUntil(
        notifyOperator(env, {
          title: "Account deletion cancelled",
          body: "A member chose to keep their account.",
          redirection: env.ORIGIN,
          metadata: { event: "deletion_cancelled", source: "web" },
        }),
      );
      return { ok: true };
    },
  }),
};
