import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { ActionError, defineAction } from "astro:actions";
import { z } from "astro/zod";
import { env } from "cloudflare:workers";
import { relyingParty } from "../lib/auth/config";
import { LOGIN_COOKIE, clearLoginBrowser, issueLoginToken, redeemLoginCode, sendLoginEmail, setLoginBrowser } from "../lib/auth/email-link";
import {
  authenticationOptions,
  deletePasskey,
  listPasskeys,
  registerPasskey,
  registrationOptions,
  renamePasskey,
  verifyPasskey,
} from "../lib/auth/passkeys";
import { createSession, endAllSessions, endSession } from "../lib/auth/sessions";
import { OWNER_ID } from "../lib/auth/users";
import { bags, options, pricing, settings, stats } from "./data";

const webauthnResponse = <T>() => z.custom<T>((v) => typeof v === "object" && v !== null && "id" in v);
const passkeyName = z.string().trim().min(1).max(60);

export const server = {
  auth: {
    signInOptions: defineAction({
      handler: (_input, ctx) => authenticationOptions(env.DB, relyingParty(env, ctx.request)),
    }),

    signIn: defineAction({
      input: z.object({ response: webauthnResponse<AuthenticationResponseJSON>() }),
      handler: async ({ response }, ctx) => {
        const userId = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (!userId) throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again or use email." });
        await createSession(env.DB, ctx.cookies, userId, "passkey");
        return { ok: true };
      },
    }),

    requestEmailLink: defineAction({
      accept: "form",
      input: z.object({ email: z.string().trim() }),
      handler: async ({ email }, ctx) => {
        const browser = setLoginBrowser(ctx.cookies);
        if (email.toLowerCase() !== env.OWNER_EMAIL.toLowerCase()) return { sent: true };
        const token = await issueLoginToken(env.DB, browser);
        if (!token) return { sent: true };
        const rp = relyingParty(env, ctx.request);
        const link = `${rp.origin}/login/email?t=${encodeURIComponent(token)}`;
        if (rp.local) {
          console.log(`Sign-in link: ${link}`);
        } else {
          try {
            await sendLoginEmail(env, link);
          } catch (err) {
            const { code, message } = (err ?? {}) as { code?: string; message?: string };
            console.error("Sign-in email failed", code, message);
            throw new ActionError({ code: "INTERNAL_SERVER_ERROR", message: "The email couldn't be sent. Try again in a minute." });
          }
        }
        return { sent: true };
      },
    }),

    redeemEmailCode: defineAction({
      input: z.object({ code: z.string().trim().max(20) }),
      handler: async ({ code }, ctx) => {
        const result = await redeemLoginCode(env.DB, code, ctx.cookies.get(LOGIN_COOKIE)?.value);
        if (result === "wrong") throw new ActionError({ code: "UNAUTHORIZED", message: "That code didn't match. Check it and try again." });
        if (result === "expired") {
          throw new ActionError({ code: "UNAUTHORIZED", message: "That code expired or had too many tries. Ask for a new link." });
        }
        clearLoginBrowser(ctx.cookies);
        await createSession(env.DB, ctx.cookies, OWNER_ID, "email");
        return { ok: true };
      },
    }),

    passkeys: defineAction({
      handler: (_input, ctx) => listPasskeys(env.DB, ctx.locals.session!.userId),
    }),

    registerOptions: defineAction({
      handler: (_input, ctx) => registrationOptions(env.DB, ctx.locals.session!.userId, relyingParty(env, ctx.request)),
    }),

    register: defineAction({
      input: z.object({ name: passkeyName, response: webauthnResponse<RegistrationResponseJSON>() }),
      handler: async ({ name, response }, ctx) => {
        const passkey = await registerPasskey(env.DB, relyingParty(env, ctx.request), response, name, ctx.locals.session!.userId);
        if (!passkey) throw new ActionError({ code: "BAD_REQUEST", message: "That passkey couldn't be saved. Try again." });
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
        if (!(await deletePasskey(env.DB, ctx.locals.session!.userId, id))) throw new ActionError({ code: "NOT_FOUND" });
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
