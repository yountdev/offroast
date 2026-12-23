export interface ExportConfig {
  accountId: string;
  databaseId: string;
  token: string;
  /** Asked before the export and again before saving, since a saved dump can't be replaced. */
  paused?: () => boolean;
}

// Workers Free allows 50 subrequests per invocation.
const MAX_POLLS = 30;

interface ExportState {
  at_bookmark?: string;
  status?: string;
  error?: string;
  signed_url?: string;
  result?: { signed_url?: string };
}

async function callExport(config: ExportConfig, body: object, request: typeof fetch): Promise<ExportState> {
  const res = await request(
    `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/export`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ output_format: "polling", ...body }),
    },
  );
  if (!res.ok) throw new Error(`D1 export returned HTTP ${res.status}`);
  const { result } = (await res.json()) as { result?: ExportState };
  if (!result || result.status === "error") throw new Error(`D1 export failed: ${result?.error ?? "no result"}`);
  return result;
}

/** Starts an export and waits for its download link. */
async function exportUrl(config: ExportConfig, request: typeof fetch, pollMs: number): Promise<string> {
  let state = await callExport(config, {}, request);
  for (let poll = 0; poll < MAX_POLLS; poll++) {
    const url = state.result?.signed_url ?? state.signed_url;
    if (url) return url;
    if (!state.at_bookmark) throw new Error("D1 export returned no bookmark");
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    state = await callExport(config, { current_bookmark: state.at_bookmark }, request);
  }
  throw new Error("D1 export took too long");
}

/** The first run that succeeds each month writes the monthly dump. */
export function dumpKeys(date: Date): string[] {
  const day = date.toISOString().slice(0, 10);
  return [`daily/${day}.sql.gz`, `monthly/${day.slice(0, 7)}.sql.gz`];
}

/** Each call starts a new export, so a retry never waits on one that died. */
export async function saveDump(
  config: ExportConfig,
  bucket: R2Bucket,
  keys: string[],
  request: typeof fetch = fetch,
  pollMs = 2000,
): Promise<string[]> {
  // The bucket lock refuses overwrites, so skip what is already saved.
  const missing: string[] = [];
  for (const key of keys) if (!(await bucket.head(key))) missing.push(key);
  if (missing.length === 0 || config.paused?.()) return [];

  const res = await request(await exportUrl(config, request, pollMs));
  if (!res.ok) throw new Error(`Dump download returned HTTP ${res.status}`);
  const sql = await res.arrayBuffer();
  if (!new TextDecoder().decode(sql.slice(0, 6)).startsWith("PRAGMA")) throw new Error("The dump isn't SQL");

  const gzipped = await new Response(
    new Response(sql).body!.pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
  for (const key of missing) {
    if (config.paused?.()) throw new Error("Maintenance started, so the dump wasn't saved");
    await bucket.put(key, gzipped, { httpMetadata: { contentType: "application/gzip" } });
  }
  return missing;
}
