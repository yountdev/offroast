import { AsyncLocalStorage } from "node:async_hooks";
import { type LogContext, registerLogContextStore } from "./log";

// Registers AsyncLocalStorage for the main offroast Worker (which enables nodejs_compat).
// Kept separate from src/lib/log.ts so workers/backup can bundle log.ts without nodejs_compat.
registerLogContextStore(new AsyncLocalStorage<LogContext>());
