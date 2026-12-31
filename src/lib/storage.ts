type StorageKind = "session" | "local";

function getStorage(kind: StorageKind): Storage | null {
  try {
    const storage = kind === "local" ? globalThis.localStorage : globalThis.sessionStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

export function safeGetItem(key: string, kind: StorageKind = "session"): string | null {
  try {
    return getStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function safeSetItem(key: string, value: string, kind: StorageKind = "session"): boolean {
  try {
    const storage = getStorage(kind);
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveItem(key: string, kind: StorageKind = "session"): boolean {
  try {
    const storage = getStorage(kind);
    if (!storage) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveByPrefix(prefix: string, kind: StorageKind = "session"): boolean {
  try {
    const storage = getStorage(kind);
    if (!storage) return false;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safeGetJson<T>(key: string, kind: StorageKind = "session"): T | null {
  const raw = safeGetItem(key, kind);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
