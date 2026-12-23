import type { TFunction } from "i18next";
import { ApiError } from "@/api/errors";
import { toast } from "@/components/ui/toast";

export function extractErrorDetail(error: unknown): string | undefined {
  if (error instanceof ApiError) {
    const msg = error.message?.trim();
    if (msg) return msg;
    if (typeof error.detail === "string" && error.detail.trim()) {
      return error.detail.trim();
    }
    return `HTTP ${error.status}`;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return undefined;
}

/**
 * Shows an error toast with a contextual fallback title (e.g. `common.saveFailed`)
 * and includes the backend/exception detail in the toast description.
 */
export function toastError(
  error: unknown,
  fallbackKey: string,
  t: TFunction,
) {
  const title = t(fallbackKey);
  const detail = extractErrorDetail(error);
  toast.add({
    title,
    description: detail && detail !== title ? detail : undefined,
    type: "error",
  });
}
