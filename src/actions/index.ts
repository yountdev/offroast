import { deferLogged } from "../lib/defer";
import { log } from "../lib/log";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import { z } from "astro/zod";
import { env, waitUntil } from "cloudflare:workers";
import { accountOverview, notifyPasskeyChange } from "../lib/auth/account";
import { passesTurnstile, type SignInLimitKind, TOO_MANY_TRIES, withinSignInLimit } from "../lib/auth/abuse";
import { relyingParty } from "../lib/auth/config";
import {
  LOGIN_COOKIE,
  MailLimitError,
  checkLoginToken,
  clearLoginBrowser,
  consumeLoginToken,
  emailConfirmCode,
  emailSignIn,
  isSignupLink,
  redactEmail,
  redeemLoginCode,
  setLoginBrowser,
} from "../lib/auth/email-link";
import { recordEvent } from "../lib/auth/events";
import {
  authenticationOptions,
  deletePasskey,
  hasPasskey,
  listPasskeys,
  passkeyAccount,
  registerPasskey,
  registrationOptions,
  renamePasskey,
  verifyPasskey,
} from "../lib/auth/passkeys";
import {
  createSession,
  endAllSessions,
  endSession,
  endSessionByHash,
  type Session,
  type SessionMethod,
} from "../lib/auth/sessions";
import { findUserByEmail, resolveUserForEmail } from "../lib/auth/users";
import { DbError } from "../lib/db/errors";
import { openSignupPause, whenEmailWorks } from "../lib/limits";
import { notifyNewMember } from "../lib/notify";
import { deviceName } from "../lib/device-name";
import { account, needsRecentSignIn } from "./account";
import { bags, notes, options, pricing, settings, stats } from "./data";

const webauthnResponse = <T>() => z.custom<T>((v) => typeof v === "object" && v !== null && "id" in v);
const passkeyName = z.string().trim().min(1).max(60);

async function limitSignIn(request: Request, kind: SignInLimitKind) {
  if (await withinSignInLimit(env, request, kind)) return;
  throw new ActionError({ code: "TOO_MANY_REQUESTS", message: TOO_MANY_TRIES[kind] });
}

async function replaceSession(ctx: ActionAPIContext, session: Session, method: SessionMethod) {
  await createSession(env.DB, ctx.cookies, session.userId, method, deviceName(ctx.request.headers.get("user-agent")));
  await endSessionByHash(env.DB, session.idHash);
}

export const server = {
  auth: {
    signInOptions: defineAction({
      handler: async (_input, ctx) => {
        await limitSignIn(ctx.request, "passkey");
        return authenticationOptions(env.DB, relyingParty(env, ctx.request));
      },
    }),

    signIn: defineAction({
      input: z.object({ response: webauthnResponse<AuthenticationResponseJSON>() }),
      handler: async ({ response }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const userId = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (!userId)
          throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again or use email." });
        const device = deviceName(ctx.request.headers.get("user-agent"));
        await createSession(env.DB, ctx.cookies, userId, "passkey", device);
        await recordEvent(env.DB, userId, "signin_passkey", device);
        return { ok: true };
      },
    }),

    /** Signs in again with a passkey, for actions that need a recent sign-in. */
    confirm: defineAction({
      input: z.object({ response: webauthnResponse<AuthenticationResponseJSON>() }),
      handler: async ({ response }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const session = ctx.locals.session!;
        const userId = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (userId !== session.userId)
          throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again." });
        await replaceSession(ctx, session, "passkey");
        return { ok: true };
      },
    }),

    /** The same, for people without a passkey at hand. */
    sendConfirmCode: defineAction({
      handler: async (_input, ctx) => {
        await limitSignIn(ctx.request, "email");
        const { email } = await accountOverview(env.DB, ctx.locals.session!);
        const sent = await emailConfirmCode(
          env,
          relyingParty(env, ctx.request),
          email,
          setLoginBrowser(ctx.cookies),
        ).catch((err) => {
          if (err instanceof MailLimitError)
            throw new ActionError({
              code: "TOO_MANY_REQUESTS",
              message: "Off Roast can't send you another code right now. Use a passkey, or try again in a few hours.",
            });
          const { code, message } = (err ?? {}) as { code?: string; message?: string };
          const detail = typeof message === "string" ? message : typeof err === "string" ? err : undefined;
          log.error("confirm_code_email_failed", { code, detail: detail ? redactEmail(detail) : undefined });
          return null;
        });
        if (sent === null)
          throw new ActionError({
            code: "SERVICE_UNAVAILABLE",
            message: "The code couldn't be sent. Try again in a minute.",
          });
        if (!sent)
          throw new ActionError({ code: "TOO_MANY_REQUESTS", message: "Too many codes sent. Try again later." });
        return { email };
      },
    }),

    confirmCode: defineAction({
      input: z.object({ code: z.string().trim().max(20) }),
      handler: async ({ code }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const session = ctx.locals.session!;
        const result = await redeemLoginCode(env.DB, code, ctx.cookies.get(LOGIN_COOKIE)?.value);
        if (result === "wrong")
          throw new ActionError({ code: "UNAUTHORIZED", message: "That code didn't match. Check it and try again." });
        if (result === "expired" || (await findUserByEmail(env.DB, result.email))?.id !== session.userId) {
          throw new ActionError({
            code: "UNAUTHORIZED",
            message: "That code expired or had too many tries. Ask for a new one.",
          });
        }
        clearLoginBrowser(ctx.cookies);
        await replaceSession(ctx, session, "email");
        return { ok: true };
      },
    }),

    requestEmailLink: defineAction({
      accept: "form",
      input: z.object({
        email: z.string().trim().max(320),
        invite: z.string().trim().max(40).optional(),
        signup: z.literal("1").optional(),
        "cf-turnstile-response": z.string().max(4096).optional(),
      }),
      handler: async (input, ctx) => {
        await limitSignIn(ctx.request, "email");
        if (
          !(await passesTurnstile(
            env.TURNSTILE_SECRET_KEY,
            input["cf-turnstile-response"],
            relyingParty(env, ctx.request),
          ))
        ) {
          throw new ActionError({
            code: "FORBIDDEN",
            message: "The spam check didn't go through. Try again, or use a passkey.",
          });
        }
        // Decided by the form, never the address, so it can't show who has an account.
        const pause = input.signup || input.invite ? await openSignupPause(env.DB) : null;
        if (pause) return { sent: false as const, until: pause.until };
        await whenEmailWorks(env.DB).catch((err: unknown) => {
          if (err instanceof DbError) throw new ActionError({ code: err.code, message: err.message });
          throw err;
        });
        const browser = setLoginBrowser(ctx.cookies);
        waitUntil(
          emailSignIn(env, relyingParty(env, ctx.request), {
            email: input.email,
            invite: input.invite || undefined,
            // Only the sign-up form shows the terms.
            newAccounts: input.signup === "1",
            browser,
            via: "link",
          }),
        );
        return { sent: true as const };
      },
    }),

    checkEmailLink: defineAction({
      input: z.object({ token: z.string().min(1).max(200) }),
      handler: async ({ token }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const status = await checkLoginToken(env.DB, token, ctx.cookies.get(LOGIN_COOKIE)?.value);
        const signup = await isSignupLink(env.DB, token);
        return { status, signup };
      },
    }),

    consumeEmailLink: defineAction({
      input: z.object({ token: z.string().min(1).max(200), timeZone: z.string().max(60).optional() }),
      handler: async ({ token, timeZone }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const verified = await consumeLoginToken(env.DB, token, ctx.cookies.get(LOGIN_COOKIE)?.value);
        if (!verified)
          return { ok: false as const, reason: "expired" as const, signup: await isSignupLink(env.DB, token) };
        const resolved = await resolveUserForEmail(env.DB, verified, timeZone);
        if (!resolved) return { ok: false as const, reason: "refused" as const, signup: true };
        const device = deviceName(ctx.request.headers.get("user-agent"));
        clearLoginBrowser(ctx.cookies);
        await createSession(env.DB, ctx.cookies, resolved.id, "email", device);
        await recordEvent(env.DB, resolved.id, "signin_email", device);
        if (resolved.created) waitUntil(notifyNewMember(env));
        const isSignup = verified.purpose === "signup";
        const suggestPasskey = !isSignup && !(await hasPasskey(env.DB, resolved.id));
        return {
          ok: true as const,
          redirect: isSignup ? "/welcome" : "/",
          suggestPasskey,
        };
      },
    }),

    redeemEmailCode: defineAction({
      input: z.object({ code: z.string().trim().max(20), timeZone: z.string().max(60).optional() }),
      handler: async ({ code, timeZone }, ctx) => {
        await limitSignIn(ctx.request, "verify");
        const result = await redeemLoginCode(env.DB, code, ctx.cookies.get(LOGIN_COOKIE)?.value);
        const resolved = typeof result === "string" ? null : await resolveUserForEmail(env.DB, result, timeZone);
        // One answer for every failure so a wrong code can't reveal whether an address has an account.
        if (!resolved) {
          throw new ActionError({
            code: "UNAUTHORIZED",
            message: "That code didn't work. Check it, or ask for a new one.",
          });
        }
        clearLoginBrowser(ctx.cookies);
        const device = deviceName(ctx.request.headers.get("user-agent"));
        await createSession(env.DB, ctx.cookies, resolved.id, "email", device);
        await recordEvent(env.DB, resolved.id, "signin_email", device);
        if (resolved.created) waitUntil(notifyNewMember(env));
        const isNew = typeof result === "object" && result.purpose === "signup";
        const suggestPasskey = !isNew && !(await hasPasskey(env.DB, resolved.id));
        return { isNew, suggestPasskey };
      },
    }),

    passkeys: defineAction({
      handler: (_input, ctx) => listPasskeys(env.DB, ctx.locals.session!.userId),
    }),

    /** Always the signed-in account, so a page can't rename anyone else's passkeys. */
    passkeyAccount: defineAction({
      handler: async (_input, ctx) => ({
        rpId: env.RP_ID,
        ...(await passkeyAccount(env.DB, ctx.locals.session!.userId)),
      }),
    }),

    registerOptions: defineAction({
      handler: async (_input, ctx) =>
        registrationOptions(env.DB, needsRecentSignIn(ctx).userId, relyingParty(env, ctx.request)),
    }),

    register: defineAction({
      input: z.object({ name: passkeyName, response: webauthnResponse<RegistrationResponseJSON>() }),
      handler: async ({ name, response }, ctx) => {
        needsRecentSignIn(ctx);
        const passkey = await registerPasskey(
          env.DB,
          relyingParty(env, ctx.request),
          response,
          name,
          ctx.locals.session!.userId,
        );
        if (!passkey)
          throw new ActionError({ code: "BAD_REQUEST", message: "That passkey couldn't be saved. Try again." });
        await recordEvent(env.DB, ctx.locals.session!.userId, "passkey_added", name);
        deferLogged(waitUntil, "account.notice_failed", () =>
          notifyPasskeyChange(env, ctx.locals.session!.userId, "passkey_added"),
        );
        return passkey;
      },
    }),

    renamePasskey: defineAction({
      input: z.object({ id: z.string(), name: passkeyName }),
      handler: async ({ id, name }, ctx) => {
        if (!(await renamePasskey(env.DB, ctx.locals.session!.userId, id, name)))
          throw new ActionError({ code: "NOT_FOUND" });
        return { ok: true };
      },
    }),

    deletePasskey: defineAction({
      input: z.object({ id: z.string() }),
      handler: async ({ id }, ctx) => {
        const session = needsRecentSignIn(ctx);
        const name = await deletePasskey(env.DB, session.userId, id, session.idHash);
        if (name === null) throw new ActionError({ code: "NOT_FOUND" });
        await recordEvent(env.DB, session.userId, "passkey_removed", name);
        deferLogged(waitUntil, "account.notice_failed", () =>
          notifyPasskeyChange(env, session.userId, "passkey_removed"),
        );
        return { ok: true };
      },
    }),

    signOut: defineAction({
      accept: "form",
      handler: async (_input, ctx) => {
        await endSession(env.DB, ctx.cookies, ctx.locals.session);
        return { ok: true };
      },
    }),

    signOutEverywhere: defineAction({
      accept: "form",
      handler: async (_input, ctx) => {
        await endAllSessions(env.DB, ctx.cookies, ctx.locals.session!.userId);
        return { ok: true };
      },
    }),
  },
  account,
  bags,
  notes,
  options,
  stats,
  settings,
  pricing,
};
