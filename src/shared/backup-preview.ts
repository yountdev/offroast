/** Maximum JSON backup upload size (5 MiB) to stay within Worker memory and D1 statement limits. */
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export const RESTORABLE_KEYS = [
  "roasters",
  "origins",
  "tags",
  "bags",
  "bag_tags",
  "freezes",
  "bag_notes",
  "sellers",
  "subscriptions",
  "orders",
  "settings",
  "rest",
] as const;

const ARRAY_KEYS = [
  "roasters",
  "origins",
  "tags",
  "bags",
  "bag_tags",
  "freezes",
  "bag_notes",
  "sellers",
  "subscriptions",
  "orders",
] as const;

export type BackupReadResult = { ok: true; raw: Record<string, unknown> } | { ok: false; error: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/**
 * Lightweight, CSP-safe client validator (no Zod JIT/eval in the browser).
 * Full schema validation runs authoritatively on the server in `POST /api/restore`.
 */
function inspectBackupObject(raw: unknown): BackupReadResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "This file isn't a valid Off Roast backup." };
  }
  if (raw.format !== "offroast") {
    return { ok: false, error: "This file isn't an Off Roast backup." };
  }
  if (raw.version !== 1) {
    const label = typeof raw.version === "number" || typeof raw.version === "string" ? ` (${raw.version})` : "";
    return { ok: false, error: `This backup version${label} isn't supported.` };
  }
  if (!RESTORABLE_KEYS.some((key) => raw[key] !== undefined)) {
    return { ok: false, error: "This backup file doesn't contain any data to restore." };
  }

  for (const key of ARRAY_KEYS) {
    const val = raw[key];
    if (val !== undefined && !Array.isArray(val)) {
      return { ok: false, error: `Invalid "${key}" section in backup file.` };
    }
  }
  if (raw.settings !== undefined && !isPlainObject(raw.settings)) {
    return { ok: false, error: 'Invalid "settings" section in backup file.' };
  }
  if (raw.rest !== undefined && !isPlainObject(raw.rest)) {
    return { ok: false, error: 'Invalid "rest" section in backup file.' };
  }

  return { ok: true, raw };
}

export function inspectBackupText(rawText: string): BackupReadResult {
  if (new TextEncoder().encode(rawText).byteLength > MAX_BACKUP_BYTES) {
    return { ok: false, error: "This backup file is too large (maximum 5 MB)." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Couldn't read this file as JSON." };
  }
  return inspectBackupObject(parsed);
}
