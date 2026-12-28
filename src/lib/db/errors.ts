export type DbErrorCode = "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "TOO_MANY_REQUESTS" | "SERVICE_UNAVAILABLE";

export class DbError extends Error {
  constructor(
    readonly code: DbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DbError";
  }
}

export const notFound = (what: string) => new DbError("NOT_FOUND", `${what} not found.`);
export const conflict = (message: string) => new DbError("CONFLICT", message);
export const badRequest = (message: string) => new DbError("BAD_REQUEST", message);
export const serviceUnavailable = (message: string) => new DbError("SERVICE_UNAVAILABLE", message);

/** Turns a limit the database enforces (migrations/0022) into a message people can read. */
export function asDbError(err: unknown): unknown {
  const limit = err instanceof Error && /limit reached: ([\d,]+ [\w ]+)/.exec(err.message);
  return limit ? conflict(`You've reached the limit of ${limit[1]}.`) : err;
}
