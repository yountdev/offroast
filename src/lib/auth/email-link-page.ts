import type { AstroGlobal } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { readForm } from "../body";
import { deviceName } from "../device-name";
import { notifyNewMember } from "../notify";
import { TOO_MANY_TRIES, withinSignInLimit } from "./abuse";
import { checkLoginToken, clearLoginBrowser, consumeLoginToken, isSignupLink, LOGIN_COOKIE } from "./email-link";
import { recordEvent } from "./events";
import { createSession } from "./sessions";
import { resolveUserForEmail } from "./users";

export type EmailLinkView = "checking" | "sign-in" | "other-browser" | "expired" | "missing" | "refused" | "error";

type EmailLinkPageResult =
  { response: Response } | { view: EmailLinkView; token: string; signup: boolean; preview: boolean };

/** Shared GET/POST server handler for `/login/email` and `/signup/email`. */
export async function handleEmailLinkPage(astro: AstroGlobal, defaultSignup: boolean): Promise<EmailLinkPageResult> {
  // Legacy ?t= links are kept working for one release; new links use #t= so tokens stay out of request analytics.
  let token = astro.url.searchParams.get("t") ?? "";
  const browser = astro.cookies.get(LOGIN_COOKIE)?.value;
  let view: EmailLinkView = "expired";
  const preview = __DEMO_PREVIEW__ && astro.locals.preview;

  if (astro.request.method === "POST") {
    if (!(await withinSignInLimit(env, astro.request, "verify"))) {
      return { response: new Response(TOO_MANY_TRIES.verify, { status: 429 }) };
    }
    const parsed = await readForm(astro.request, 16 * 1024);
    if (!parsed.ok) {
      return {
        response:
          parsed.reason === "too-large"
            ? new Response("That request is too big.", { status: 413 })
            : new Response("Invalid form submission.", { status: 400 }),
      };
    }
    const form = parsed.form;
    token = String(form.get("t") ?? "");
    const verified = token ? await consumeLoginToken(env.DB, token, browser) : null;
    if (verified) view = "refused";
    const resolved = verified && (await resolveUserForEmail(env.DB, verified, String(form.get("tz") ?? "")));
    if (resolved) {
      const device = deviceName(astro.request.headers.get("user-agent"));
      clearLoginBrowser(astro.cookies);
      await createSession(env.DB, astro.cookies, resolved.id, "email", device);
      await recordEvent(env.DB, resolved.id, "signin_email", device);
      if (resolved.created) waitUntil(notifyNewMember(env));
      return {
        response: astro.redirect(verified.purpose === "signup" ? "/welcome" : "/", 303),
      };
    }
    if (!token) view = "missing";
  } else if (preview) {
    view = preview.emailLink === "code" ? "other-browser" : preview.emailLink;
  } else if (token) {
    if (!(await withinSignInLimit(env, astro.request, "verify"))) {
      return { response: new Response(TOO_MANY_TRIES.verify, { status: 429 }) };
    }
    const check = await checkLoginToken(env.DB, token, browser);
    if (check === "same-browser") view = "sign-in";
    else if (check === "other-browser") view = "other-browser";
  } else {
    view = "checking";
  }

  const signup =
    defaultSignup ||
    view === "refused" ||
    (preview ? preview.newAccount : !!token && (await isSignupLink(env.DB, token)));
  astro.response.headers.set("Cache-Control", "no-store");
  astro.response.headers.set("Referrer-Policy", "no-referrer");

  return { view, token, signup, preview: !!preview };
}
