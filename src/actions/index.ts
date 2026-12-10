import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { ActionError, defineAction } from "astro:actions";
import { z } from "astro/zod";
import { env } from "cloudflare:workers";
import { relyingParty } from "../lib/auth/config";
import { issueLoginToken, sendLoginEmail } from "../lib/auth/email-link";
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
import { bags, options, settings, stats } from "./data";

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
        const ok = await verifyPasskey(env.DB, relyingParty(env, ctx.request), response);
        if (!ok) throw new ActionError({ code: "UNAUTHORIZED", message: "That passkey didn't work. Try again or use email." });
        await createSession(env.DB, ctx.cookies, "passkey");
        return { ok: true };
      },
    }),

    requestEmailLink: defineAction({
      accept: "form",
      input: z.object({ email: z.string().trim() }),
      handler: async ({ email }, ctx) => {
        if (email.toLowerCase() !== env.OWNER_EMAIL.toLowerCase()) return { sent: true };
        const token = await issueLoginToken(env.DB);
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

    passkeys: defineAction({
      handler: () => listPasskeys(env.DB),
    }),

    registerOptions: defineAction({
      handler: (_input, ctx) => registrationOptions(env.DB, relyingParty(env, ctx.request)),
    }),

    register: defineAction({
      input: z.object({ name: passkeyName, response: webauthnResponse<RegistrationResponseJSON>() }),
      handler: async ({ name, response }, ctx) => {
        const passkey = await registerPasskey(env.DB, relyingParty(env, ctx.request), response, name);
        if (!passkey) throw new ActionError({ code: "BAD_REQUEST", message: "That passkey couldn't be saved. Try again." });
        return passkey;
      },
    }),

    renamePasskey: defineAction({
      input: z.object({ id: z.string(), name: passkeyName }),
      handler: async ({ id, name }) => {
        if (!(await renamePasskey(env.DB, id, name))) throw new ActionError({ code: "NOT_FOUND" });
        return { ok: true };
      },
    }),

    deletePasskey: defineAction({
      input: z.object({ id: z.string() }),
      handler: async ({ id }) => {
        if (!(await deletePasskey(env.DB, id))) throw new ActionError({ code: "NOT_FOUND" });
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
        await endAllSessions(env.DB, ctx.cookies);
        return { ok: true };
      },
    }),
  },
  bags,
  options,
  stats,
  settings,
};
