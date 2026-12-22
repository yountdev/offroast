export interface ExportConfig {
  accountId: string;
  databaseId: string;
  token: string;
}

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

export async function startExport(config: ExportConfig, request: typeof fetch = fetch): Promise<string> {
  const { at_bookmark } = await callExport(config, {}, request);
  if (!at_bookmark) throw new Error("D1 export returned no bookmark");
  return at_bookmark;
}

export function dumpKeys(date: Date): string[] {
  const day = date.toISOString().slice(0, 10);
  const keys = [`daily/${day}.sql.gz`];
  if (day.endsWith("-01")) keys.push(`monthly/${day.slice(0, 7)}.sql.gz`);
  return keys;
}

/** Throws while the export isn't ready, so the workflow step retries. */
export async function saveExport(
  config: ExportConfig,
  bookmark: string,
  bucket: R2Bucket,
  keys: string[],
  request: typeof fetch = fetch,
): Promise<string[]> {
  // The bucket lock refuses overwrites, so a retry must skip what it already wrote.
  const missing: string[] = [];
  for (const key of keys) if (!(await bucket.head(key))) missing.push(key);
  if (missing.length === 0) return [];

  const state = await callExport(config, { current_bookmark: bookmark }, request);
  const url = state.result?.signed_url ?? state.signed_url;
  if (!url) throw new Error("D1 export isn't ready yet");

  const res = await request(url);
  if (!res.ok) throw new Error(`Dump download returned HTTP ${res.status}`);
  const sql = await res.arrayBuffer();
  if (!new TextDecoder().decode(sql.slice(0, 6)).startsWith("PRAGMA")) throw new Error("The dump isn't SQL");

  const gzipped = await new Response(
    new Response(sql).body!.pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
  for (const key of missing) {
    await bucket.put(key, gzipped, { httpMetadata: { contentType: "application/gzip" } });
  }
  return missing;
}
