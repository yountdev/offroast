import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import { z } from "astro/zod";
import { env, waitUntil } from "cloudflare:workers";
import { passesTurnstile, withinSignInLimit } from "../lib/auth/abuse";
import { relyingParty } from "../lib/auth/config";
import { LOGIN_COOKIE, clearLoginBrowser, emailSignIn, redeemLoginCode, setLoginBrowser } from "../lib/auth/email-link";
import { recordEvent } from "../lib/auth/events";
import {
  authenticationOptions,
  deletePasskey,
  listPasskeys,
  registerPasskey,
  registrationOptions,
  renamePasskey,
  verifyPasskey,
} from "../lib/auth/passkeys";
import { createSession, endAllSessions, endSession, endSessionByHash } from "../lib/auth/sessions";
import { signedInRecently } from "../lib/auth/step-up";
import { userForEmail } from "../lib/auth/users";
import { bags, options, pricing, settings, stats } from "./data";

const webauthnResponse = <T>() => z.custom<T>((v) => typeof v === "object" && v !== null && "id" in v);
const passkeyName = z.string().trim().min(1).max(60);

async function limitSignIn(request: Request, kind: "email" | "passkey") {
  if (await withinSignInLimit(env, request, kind)) return;
  throw new ActionError({ code: "TOO_MANY_REQUESTS", message: "Too many tries. Wait a minute and try again." });
}

/** A borrowed or stolen session can't change how the account is signed in to. */
function needsRecentSignIn(ctx: ActionAPIContext) {
  const session = ctx.locals.session!;
  if (!signedInRecently(session)) throw new ActionError({ code: "FORBIDDEN", message: "Confirm it's you first." });
  return session;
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
        const userId = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (!userId) throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again or use email." });
        await createSession(env.DB, ctx.cookies, userId, "passkey");
        await recordEvent(env.DB, userId, "signin_passkey");
        return { ok: true };
      },
    }),

    /** Signs in again with a passkey, for actions that need a recent sign-in. */
    confirm: defineAction({
      input: z.object({ response: webauthnResponse<AuthenticationResponseJSON>() }),
      handler: async ({ response }, ctx) => {
        const session = ctx.locals.session!;
        const userId = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (userId !== session.userId) throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again." });
        await createSession(env.DB, ctx.cookies, userId, "passkey");
        await endSessionByHash(env.DB, session.idHash);
        return { ok: true };
      },
    }),

    requestEmailLink: defineAction({
      accept: "form",
      input: z.object({ email: z.string().trim().max(320), "cf-turnstile-response": z.string().max(4096).optional() }),
      handler: async (input, ctx) => {
        await limitSignIn(ctx.request, "email");
        if (!(await passesTurnstile(env.TURNSTILE_SECRET_KEY, input["cf-turnstile-response"]))) {
          throw new ActionError({ code: "FORBIDDEN", message: "The spam check didn't go through. Try again, or use a passkey." });
        }
        const browser = setLoginBrowser(ctx.cookies);
        waitUntil(emailSignIn(env, relyingParty(env, ctx.request), { email: input.email, browser, via: "link" }));
        return { sent: true };
      },
    }),

    redeemEmailCode: defineAction({
      input: z.object({ code: z.string().trim().max(20), timeZone: z.string().max(60).optional() }),
      handler: async ({ code, timeZone }, ctx) => {
        const result = await redeemLoginCode(env.DB, code, ctx.cookies.get(LOGIN_COOKIE)?.value);
        if (result === "wrong") throw new ActionError({ code: "UNAUTHORIZED", message: "That code didn't match. Check it and try again." });
        const userId = result === "expired" ? null : await userForEmail(env.DB, result, timeZone);
        if (!userId) {
          throw new ActionError({ code: "UNAUTHORIZED", message: "That code expired or had too many tries. Ask for a new link." });
        }
        clearLoginBrowser(ctx.cookies);
        await createSession(env.DB, ctx.cookies, userId, "email");
        await recordEvent(env.DB, userId, "signin_email");
        return { ok: true };
      },
    }),

    passkeys: defineAction({
      handler: (_input, ctx) => listPasskeys(env.DB, ctx.locals.session!.userId),
    }),

    registerOptions: defineAction({
      handler: async (_input, ctx) => registrationOptions(env.DB, needsRecentSignIn(ctx).userId, relyingParty(env, ctx.request)),
    }),

    register: defineAction({
      input: z.object({ name: passkeyName, response: webauthnResponse<RegistrationResponseJSON>() }),
      handler: async ({ name, response }, ctx) => {
        needsRecentSignIn(ctx);
        const passkey = await registerPasskey(env.DB, relyingParty(env, ctx.request), response, name, ctx.locals.session!.userId);
        if (!passkey) throw new ActionError({ code: "BAD_REQUEST", message: "That passkey couldn't be saved. Try again." });
        await recordEvent(env.DB, ctx.locals.session!.userId, "passkey_added", name);
        return passkey;
      },
    }),

    renamePasskey: defineAction({
      input: z.object({ id: z.string(), name: passkeyName }),
      handler: async ({ id, name }, ctx) => {
        if (!(await renamePasskey(env.DB, ctx.locals.session!.userId, id, name))) throw new ActionError({ code: "NOT_FOUND" });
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
  bags,
  options,
  stats,
  settings,
  pricing,
};
