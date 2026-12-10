export type DbErrorCode = "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT";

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
