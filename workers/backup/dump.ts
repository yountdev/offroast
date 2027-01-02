import { fetchOk } from "../../src/lib/fetch-timeout";
import { errorFields, log } from "../../src/lib/log";

export interface ExportConfig {
  accountId: string;
  databaseId: string;
  token: string;
  /** Asked before the export and again before saving, since a saved dump can't be replaced. */
  paused?: () => boolean;
}

// Workers Free allows 50 subrequests per invocation.
const MAX_POLLS = 30;
const EXPORT_POLL_TIMEOUT_MS = 15_000;
const DUMP_DOWNLOAD_TIMEOUT_MS = 180_000;
// R2 multipart uploads require uniform non-final parts of at least 5 MiB.
const PART_BYTES = 5 * 1024 * 1024;
const SQL_PREFIX = new TextEncoder().encode("PRAGMA");
const GZIP_METADATA = { httpMetadata: { contentType: "application/gzip" } } as const;
const PAUSED_ERROR = "Maintenance started, so the dump wasn't saved";

interface ExportState {
  at_bookmark?: string;
  status?: string;
  error?: string;
  signed_url?: string;
  result?: { signed_url?: string };
}

async function callExport(config: ExportConfig, body: object, request: typeof fetch): Promise<ExportState> {
  const res = await fetchOk(
    `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/export`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ output_format: "polling", ...body }),
      timeoutMs: EXPORT_POLL_TIMEOUT_MS,
      request,
    },
    (status) => `D1 export returned HTTP ${status}`,
  );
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

/** Rejects non-SQL or truncated streams while forwarding valid chunks untouched. */
function validateSqlStream(): TransformStream<Uint8Array, Uint8Array<ArrayBuffer>> {
  let checked = 0;
  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.byteLength === 0) return;
      for (let i = 0; checked < SQL_PREFIX.length && i < chunk.byteLength; i++, checked++) {
        if (chunk[i] !== SQL_PREFIX[checked]) throw new Error("The dump isn't SQL");
      }
      controller.enqueue(chunk as Uint8Array<ArrayBuffer>);
    },
    flush() {
      if (checked < SQL_PREFIX.length) throw new Error("The dump isn't SQL");
    },
  });
}

/** Each call starts a new export, so a retry never waits on one that died. */
export async function saveDump(
  config: ExportConfig,
  bucket: R2Bucket,
  keys: string[],
  request: typeof fetch = fetch,
  pollMs = 2000,
  partBytes = PART_BYTES,
): Promise<string[]> {
  // The bucket lock refuses overwrites, so skip what is already saved.
  const existing = await Promise.all(keys.map((key) => bucket.head(key)));
  const missing = keys.filter((_, i) => !existing[i]);
  if (missing.length === 0 || config.paused?.()) return [];

  const res = await fetchOk(
    await exportUrl(config, request, pollMs),
    { timeoutMs: DUMP_DOWNLOAD_TIMEOUT_MS, request },
    (status) => `Dump download returned HTTP ${status}`,
  );
  if (!res.body) throw new Error("The dump isn't SQL");

  const compressed = res.body.pipeThrough(validateSqlStream()).pipeThrough(new CompressionStream("gzip"));
  const reader = compressed.getReader();

  let buffer = new Uint8Array(partBytes);
  let buffered = 0;
  const uploads: R2MultipartUpload[] = [];
  const parts: R2UploadedPart[][] = missing.map(() => []);
  let partNumber = 0;

  const openMultipart = async () => {
    const results = await Promise.allSettled(missing.map((key) => bucket.createMultipartUpload(key, GZIP_METADATA)));
    let firstError: unknown;
    let hasError = false;
    for (const result of results) {
      if (result.status === "fulfilled") {
        uploads.push(result.value);
      } else if (!hasError) {
        hasError = true;
        firstError = result.reason;
      }
    }
    if (hasError) throw firstError;
  };

  const uploadPart = async (body: Uint8Array) => {
    if (config.paused?.()) throw new Error(PAUSED_ERROR);
    if (uploads.length === 0) await openMultipart();
    partNumber++;
    const uploaded = await Promise.all(uploads.map((upload) => upload.uploadPart(partNumber, body)));
    for (let i = 0; i < uploaded.length; i++) parts[i]!.push(uploaded[i]!);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      let offset = 0;
      while (offset < value.byteLength) {
        if (buffered === partBytes) {
          await uploadPart(buffer);
          buffer = new Uint8Array(partBytes);
          buffered = 0;
        }
        const take = Math.min(partBytes - buffered, value.byteLength - offset);
        buffer.set(value.subarray(offset, offset + take), buffered);
        buffered += take;
        offset += take;
      }
    }

    if (uploads.length === 0) {
      if (config.paused?.()) throw new Error(PAUSED_ERROR);
      const body = buffer.slice(0, buffered);
      await Promise.all(missing.map((key) => bucket.put(key, body, GZIP_METADATA)));
    } else {
      if (buffered > 0) await uploadPart(buffer.slice(0, buffered));
      if (config.paused?.()) throw new Error(PAUSED_ERROR);
      await Promise.all(uploads.map((upload, i) => upload.complete(parts[i]!)));
    }
    return missing;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (uploads.length > 0) {
      const results = await Promise.allSettled(uploads.map(async (upload) => upload.abort()));
      for (let i = 0; i < results.length; i++) {
        const result = results[i]!;
        if (result.status === "rejected") {
          log.error("backup.multipart_abort_failed", {
            key: uploads[i]!.key,
            ...errorFields(result.reason, [config.token]),
          });
        }
      }
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}
