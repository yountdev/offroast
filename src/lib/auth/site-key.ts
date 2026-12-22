/** Only shown when the server checks it. */
export const siteKey = (env: Pick<Env, "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY">) => (env.TURNSTILE_SECRET_KEY ? env.TURNSTILE_SITE_KEY : undefined);
