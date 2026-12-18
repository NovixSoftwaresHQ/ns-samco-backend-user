export type ErrorCode =
  | "VALIDATION_FAILED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "VERSION_CONFLICT"
  | "EMAIL_TAKEN"
  | "PHONE_TAKEN"
  | "USER_NOT_FOUND"
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_PENDING"
  | "ACCOUNT_SUSPENDED"
  | "RATE_LIMITED"
  | "CSRF_REJECTED"
  | "MARKET_CLOSED"
  | "INSTRUMENT_HALTED"
  | "INSTRUMENT_NOT_TRADABLE"
  | "INVALID_ORDER"
  | "ORDER_NOT_MODIFIABLE"
  | "POSITIONS_OPEN"
  | "INTERNAL";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const invalid = (message: string, details?: unknown) => new AppError(422, "VALIDATION_FAILED", message, details);
export const invalidOrder = (message: string) => new AppError(422, "INVALID_ORDER", message);
