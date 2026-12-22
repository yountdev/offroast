export interface RelyingParty {
  origins: string[];
  origin: string;
  rpID: string;
  local: boolean;
}

const allOrigins = (env: Pick<Env, "ORIGIN">) => env.ORIGIN.split(",").map((o) => o.trim());

/** Where links in emails point. */
export const siteOrigin = (env: Pick<Env, "ORIGIN">) => allOrigins(env)[0]!;

export function relyingParty(env: Env, request: Request): RelyingParty {
  const origins = allOrigins(env);
  const requestOrigin = request.headers.get("origin");
  const origin = requestOrigin && origins.includes(requestOrigin) ? requestOrigin : origins[0];
  return { origins, origin, rpID: env.RP_ID, local: env.RP_ID === "localhost" };
}
