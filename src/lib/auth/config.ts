export interface RelyingParty {
  origins: string[];
  origin: string;
  rpID: string;
  local: boolean;
}

export function relyingParty(env: Env, request: Request): RelyingParty {
  const origins = env.ORIGIN.split(",").map((o) => o.trim());
  const requestOrigin = request.headers.get("origin");
  const origin = requestOrigin && origins.includes(requestOrigin) ? requestOrigin : origins[0];
  return { origins, origin, rpID: env.RP_ID, local: env.RP_ID === "localhost" };
}
