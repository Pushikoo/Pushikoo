export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly detail?: unknown;

  constructor(
    status: number,
    message: string,
    options?: { code?: string; detail?: unknown },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.detail = options?.detail;
  }
}

export function isNotImplementedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 501;
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

export function extractApiError(
  status: number,
  body: unknown,
  fallbackMessage?: string,
): ApiError {
  if (body && typeof body === "object") {
    const obj = body as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message) {
      return new ApiError(status, obj.message, {
        code: typeof obj.code === "string" ? obj.code : undefined,
        detail: body,
      });
    }
    if (typeof obj.detail === "string" && obj.detail) {
      return new ApiError(status, obj.detail, { detail: body });
    }
    if (Array.isArray(obj.detail)) {
      const msg = obj.detail
        .map((item) => {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            const path = rec.path ?? (Array.isArray(rec.loc) ? rec.loc.join(".") : "");
            return path ? `${String(path)}: ${String(rec.message ?? rec.msg ?? "")}` : String(rec.message ?? rec.msg ?? "");
          }
          return String(item);
        })
        .filter(Boolean)
        .join("; ");
      if (msg) {
        return new ApiError(status, msg, { detail: body });
      }
    }
  }
  return new ApiError(status, fallbackMessage || `HTTP ${status}`);
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message || fallback;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler;
}

export function notifyUnauthorized() {
  unauthorizedHandler?.();
}
