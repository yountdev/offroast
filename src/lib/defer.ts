import { errorFields, log } from "./log";

type DeferFn = (work: Promise<unknown>) => void;

/**
 * Schedules background work via `waitUntil` or `ctx.defer`, catching both synchronous throws
 * (from `work()` or `defer`) and asynchronous rejections so background failures never go
 * unhandled or break the HTTP response, and always emit a structured error log.
 */
export function deferLogged<T>(
  defer: DeferFn,
  event: string,
  work: () => T | Promise<T>,
  fields?: Record<string, unknown>,
): void {
  const run = async (): Promise<T | null> => {
    try {
      return await work();
    } catch (err) {
      log.error(event, { ...fields, ...errorFields(err) });
      return null;
    }
  };
  try {
    defer(run());
  } catch (err) {
    log.error(event, { ...fields, ...errorFields(err) });
  }
}
