import { AsyncLocalStorage } from "node:async_hooks";
import { type LogContext, registerLogContextStore } from "./log";

registerLogContextStore(new AsyncLocalStorage<LogContext>());
