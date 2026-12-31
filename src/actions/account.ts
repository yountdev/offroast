import { ActionError, type ActionAPIContext } from "astro:actions";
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
import { exportSummary } from "../lib/db/export";
import { beforeWrite } from "../lib/limits";
import { notifyOperator } from "../lib/notify";
import { demoBags } from "../shared/demo-bags";
import { defineSafeAction } from "./boundary";

/**
 * A borrowed or stolen session can't change how the account is signed in to.
 * The page answers FORBIDDEN by asking for a passkey or an emailed code, then trying again.
 */
export function needsRecentSignIn(ctx: ActionAPIContext) {
  const session = ctx.locals.session!;
  if (!signedInRecently(session)) throw new ActionError({ code: "FORBIDDEN", message: "Confirm it's you first." });
  return session;
}

export const account = {
  /** Whether a download that needs a recent sign-in would work right now. */
  checkRecent: defineSafeAction({
    handler: async (_input, ctx) => {
      needsRecentSignIn(ctx);
      return { ok: true };
    },
  }),

  /** Aggregated bag buckets and section counts for the custom export builder. */
  exportSummary: defineSafeAction({
    handler: (_input, ctx) => exportSummary(env.DB, ctx.locals.session!.userId),
  }),

  /** Brings along the bags someone added in the demo, skipping any already in the account. */
  importDemoBags: defineSafeAction({
    input: z.object({ bags: demoBags }),
    handler: async ({ bags }, ctx) => {
      const { userId } = ctx.locals.session!;
      await beforeWrite(env.DB, userId);
      return { bags: await importDemoBags(env.DB, userId, bags) };
    },
  }),

  setTimeZone: defineSafeAction({
    input: z.object({ timeZone: z.string().max(60) }),
    handler: async ({ timeZone }, ctx) => ({
      timeZone: await setTimeZone(env.DB, ctx.locals.session!.userId, timeZone),
    }),
  }),

  requestEmailChange: defineSafeAction({
    input: z.object({ email: z.string().trim().max(320) }),
    handler: async ({ email }, ctx) => {
      const session = needsRecentSignIn(ctx);
      waitUntil((await requestEmailChange(env, session, email))());
      return { ok: true };
    },
  }),

  confirmEmailChange: defineSafeAction({
    input: z.object({ code: z.string().trim().max(20) }),
    handler: async ({ code }, ctx) => {
      const { email, notices } = await confirmEmailChange(env, ctx.locals.session!, code);
      waitUntil(notices());
      return { email };
    },
  }),

  endSession: defineSafeAction({
    input: z.object({ id: z.string().max(100) }),
    handler: async ({ id }, ctx) => {
      if (!(await endUserSession(env.DB, ctx.locals.session!.userId, id)))
        throw new ActionError({ code: "NOT_FOUND", message: "That device is already signed out." });
      return { ok: true };
    },
  }),

  delete: defineSafeAction({
    input: z.object({ email: z.string().trim().max(320) }),
    handler: async ({ email }, ctx) => {
      const session = needsRecentSignIn(ctx);
      const { deletingAt, timeZone, notice } = await scheduleDeletion(env, session, email);
      clearSessionCookie(ctx.cookies);
      waitUntil(
        Promise.allSettled([
          notice(),
          notifyOperator(env, {
            title: "Account deletion scheduled",
            body: "An account entered the 7-day deletion grace period.",
            group: "accounts",
            url: env.ORIGIN,
          }),
        ]),
      );
      return { deletingAt, timeZone };
    },
  }),

  keep: defineSafeAction({
    accept: "form",
    handler: async (_input, ctx) => {
      if (!(await keepAccount(env.DB, ctx.locals.session!.userId)))
        throw new ActionError({ code: "NOT_FOUND", message: "It's too late to keep this account." });
      waitUntil(
        notifyOperator(env, {
          title: "Account deletion cancelled",
          body: "A member chose to keep their account.",
          group: "accounts",
          url: env.ORIGIN,
        }),
      );
      return { ok: true };
    },
  }),
};
