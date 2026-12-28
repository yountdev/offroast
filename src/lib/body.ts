/** The body, or null once it passes `max` bytes. */
export async function readCapped(source: Request | Response, max: number): Promise<ArrayBuffer | null> {
  if (Number(source.headers.get("content-length") ?? 0) > max) {
    await source.body?.cancel();
    return null;
  }
  if (!source.body) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of source.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

export type ReadFormResult = { ok: true; form: FormData } | { ok: false; reason: "too-large" | "invalid" };

/** A submitted form, distinguishing payloads over `max` bytes from malformed multipart/form bodies. */
export async function readForm(request: Request, max: number): Promise<ReadFormResult> {
  const body = await readCapped(request, max);
  if (!body) return { ok: false, reason: "too-large" };
  try {
    const form = await new Response(body, {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
    return { ok: true, form };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
