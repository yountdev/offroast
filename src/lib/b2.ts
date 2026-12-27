/** Backblaze's own API. Shared by the backup Worker, which uploads, and the app, which checks. Keep it free of app imports. */

export interface B2Config {
  keyId: string;
  key: string;
  bucketId: string;
}

export interface B2Session {
  apiUrl: string;
  token: string;
}

interface Authorized {
  authorizationToken: string;
  apiInfo: { storageApi: { apiUrl: string; allowed: { capabilities: string[]; buckets: { id: string }[] | null } } };
}

async function answer<T>(what: string, res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { code?: string };
  if (!res.ok) throw new Error(`Backblaze ${what} returned HTTP ${res.status} ${body.code ?? ""}`.trim());
  return body;
}

/** Signs in, and refuses a key that can do more than this job needs or reach another bucket. */
export async function signIn(
  config: B2Config,
  capabilities: string[],
  request: typeof fetch = fetch,
): Promise<B2Session> {
  const res = await request("https://api.backblazeb2.com/b2api/v4/b2_authorize_account", {
    headers: { Authorization: `Basic ${btoa(`${config.keyId}:${config.key}`)}` },
  });
  const { authorizationToken: token, apiInfo } = await answer<Authorized>("sign-in", res);
  const { apiUrl, allowed } = apiInfo.storageApi;
  if ([...allowed.capabilities].sort().join() !== [...capabilities].sort().join()) {
    throw new Error(
      `The Backblaze key should only have ${capabilities.join(", ")}, but it has ${allowed.capabilities.join(", ")}`,
    );
  }
  if (allowed.buckets?.length !== 1 || allowed.buckets[0]!.id !== config.bucketId)
    throw new Error("The Backblaze key isn't limited to the backup bucket");
  return { apiUrl, token };
}

export async function call<T>(
  session: B2Session,
  name: string,
  body: object,
  request: typeof fetch = fetch,
): Promise<T> {
  const res = await request(`${session.apiUrl}/b2api/v4/${name}`, {
    method: "POST",
    headers: { Authorization: session.token },
    body: JSON.stringify(body),
  });
  return answer<T>(name, res);
}
