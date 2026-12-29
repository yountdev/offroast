/** Maximum JSON backup upload size (5 MiB) to stay within Worker memory and D1 statement limits. */
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export type RestoreMode = "merge" | "replace";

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

export interface BackupPreview {
  bags: number;
  roasters: number;
  origins: number;
  tags: number;
  freezes: number;
  notes: number;
  orders: number;
  hasSettings: boolean;
  partial: boolean;
  exportedAt: string | null;
}

export type BackupPreviewResult =
  { ok: true; raw: Record<string, unknown>; preview: BackupPreview } | { ok: false; error: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/**
 * Lightweight, CSP-safe client validator & preview builder (no Zod JIT/eval in the browser).
 * Full schema validation runs authoritatively on the server in `POST /api/restore`.
 */
export function inspectBackupObject(raw: unknown): BackupPreviewResult {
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

  const count = (key: (typeof ARRAY_KEYS)[number]) => (Array.isArray(raw[key]) ? raw[key].length : 0);

  return {
    ok: true,
    raw,
    preview: {
      bags: count("bags"),
      roasters: count("roasters"),
      origins: count("origins"),
      tags: count("tags"),
      freezes: count("freezes"),
      notes: count("bag_notes"),
      orders: count("orders"),
      hasSettings: Boolean(raw.settings || raw.rest),
      partial: Boolean(raw.partial),
      exportedAt: typeof raw.exported_at === "string" ? raw.exported_at : null,
    },
  };
}

export function inspectBackupText(rawText: string): BackupPreviewResult {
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

const pluralize = (n: number, singular: string, plural = `${singular}s`) => `${n} ${n === 1 ? singular : plural}`;

/** Formats pre-restore counts for the inline summary strip. */
export function formatBackupPreview(preview: BackupPreview): string {
  const parts: string[] = [];
  if (preview.bags > 0) parts.push(pluralize(preview.bags, "bag"));
  if (preview.roasters > 0) parts.push(pluralize(preview.roasters, "roaster"));
  if (preview.origins > 0) parts.push(pluralize(preview.origins, "origin"));
  if (preview.tags > 0) parts.push(pluralize(preview.tags, "tag"));
  if (preview.freezes > 0) parts.push(pluralize(preview.freezes, "freeze"));
  if (preview.notes > 0) parts.push(pluralize(preview.notes, "note"));
  if (preview.orders > 0) parts.push(pluralize(preview.orders, "order"));
  if (preview.hasSettings) parts.push("Settings included");
  if (!parts.length) return "No records found in this backup";
  return parts.join(" · ");
}
