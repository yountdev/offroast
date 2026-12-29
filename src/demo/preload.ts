export interface PreloadNavigator {
  onLine?: boolean;
  connection?: {
    saveData?: boolean;
  };
}

export interface SchedulePreloadOptions {
  batchSize?: number;
  idleTimeout?: number;
  fallbackDelay?: number;
  navigator?: PreloadNavigator;
  onBatchComplete?: () => void;
}

export type DemoErrorKind = "offline" | "storage";

export const OFFLINE_VIEW_TITLE = "You’re offline";
export const OFFLINE_VIEW_DESCRIPTION = "Reconnect to load this view.";
export const OFFLINE_SCREEN_ERROR =
  "You’re offline and this demo view isn’t saved on this device yet. Reconnect and try again.";
export const STORAGE_SCREEN_ERROR =
  "Couldn’t open the demo. Try refreshing the page. If it keeps happening, check that browser storage is enabled.";

const CHUNK_OR_NETWORK_ERROR =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|dynamically imported module|unable to preload css|failed to fetch|load failed|networkerror|network request failed|chunkloaderror|loading chunk/i;

const STORAGE_ERROR = /indexeddb|idb|quota|storage|sqlite|database|securityerror/i;

const STORAGE_ERROR_NAMES = new Set([
  "QuotaExceededError",
  "SecurityError",
  "InvalidStateError",
  "DataError",
  "ConstraintError",
  "VersionError",
]);

function readNavigator(): PreloadNavigator | undefined {
  if (typeof navigator === "undefined") return undefined;
  return navigator as PreloadNavigator;
}

export function shouldPreloadDemo(nav: PreloadNavigator | undefined = readNavigator()): boolean {
  if (typeof window === "undefined") return false;
  if (nav?.onLine === false) return false;
  if (nav?.connection?.saveData === true) return false;
  return true;
}

export function classifyDemoError(error: unknown, opts: { online?: boolean } = {}): DemoErrorKind {
  const name =
    typeof error === "object" && error !== null && "name" in error && typeof error.name === "string" ? error.name : "";
  const message =
    typeof error === "string"
      ? error
      : typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message
        : "";

  if (name === "ChunkLoadError" || CHUNK_OR_NETWORK_ERROR.test(message)) {
    return "offline";
  }

  if (STORAGE_ERROR_NAMES.has(name) || STORAGE_ERROR.test(message)) {
    return "storage";
  }

  const online = opts.online ?? (typeof navigator !== "undefined" ? navigator.onLine : true);
  if (online === false) {
    return "offline";
  }

  return "storage";
}

export function scheduleDemoPreload(
  tasks: ReadonlyArray<() => Promise<unknown>>,
  opts: SchedulePreloadOptions = {},
): () => void {
  const nav = opts.navigator;
  if (!shouldPreloadDemo(nav) || tasks.length === 0) {
    return () => {};
  }

  const batchSize = Math.max(1, opts.batchSize ?? 4);
  const idleTimeout = opts.idleTimeout ?? 2000;
  const fallbackDelay = opts.fallbackDelay ?? 150;

  let index = 0;
  let cancelled = false;
  let idleId: number | undefined;
  let timerId: number | undefined;

  const scheduleNext = () => {
    if (cancelled || index >= tasks.length || !shouldPreloadDemo(nav)) return;
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(
        () => {
          idleId = undefined;
          void runBatch();
        },
        { timeout: idleTimeout },
      );
    } else {
      timerId = window.setTimeout(() => {
        timerId = undefined;
        void runBatch();
      }, fallbackDelay);
    }
  };

  const runBatch = async () => {
    if (cancelled || index >= tasks.length || !shouldPreloadDemo(nav)) return;
    const batch = tasks.slice(index, index + batchSize);
    index += batch.length;
    await Promise.allSettled(
      batch.map((task) =>
        Promise.resolve()
          .then(() => task())
          .catch(() => {}),
      ),
    );
    if (cancelled) return;
    opts.onBatchComplete?.();
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event("demo-warm-assets"));
    }
    scheduleNext();
  };

  scheduleNext();

  return () => {
    cancelled = true;
    if (idleId !== undefined && typeof window !== "undefined") {
      window.cancelIdleCallback?.(idleId);
      idleId = undefined;
    }
    if (timerId !== undefined && typeof window !== "undefined") {
      window.clearTimeout(timerId);
      timerId = undefined;
    }
  };
}
