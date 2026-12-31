export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function errorBody(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): { error: { code: string; message: string } & Record<string, unknown> } {
  return { error: { code, message, ...(details ?? {}) } };
}

export function badRequest(message: string): ApiError {
  return new ApiError(400, "invalid_input", message);
}

export function unauthorized(message = "Authentication required"): ApiError {
  return new ApiError(401, "unauthorized", message);
}

export function forbidden(message = "Forbidden"): ApiError {
  return new ApiError(403, "forbidden", message);
}

export function notFound(message = "Not found"): ApiError {
  return new ApiError(404, "not_found", message);
}

export function conflict(message: string, code = "conflict", details?: Record<string, unknown>): ApiError {
  return new ApiError(409, code, message, details);
}

export function apiError(
  statusCode: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): ApiError {
  return new ApiError(statusCode, code, message, details);
}
