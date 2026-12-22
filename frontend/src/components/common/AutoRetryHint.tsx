import { useTranslation } from "react-i18next";
import type { FlowItem } from "@/api/types";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, formatDateTime, getIntlLocale } from "@/lib/utils";

/**
 * Displays a muted auto-retry notice for failed flow items that have an
 * `auto_retry_at` timestamp. Renders nothing for non-failed items or items
 * without an auto-retry schedule.
 */
export function AutoRetryHint({
  item,
  className,
}: {
  item: Pick<FlowItem, "status" | "auto_retry_at">;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  if (item.status !== "failed" || !item.auto_retry_at) return null;

  const retryMs = new Date(item.auto_retry_at).getTime();
  if (Number.isNaN(retryMs)) return null;

  if (retryMs <= Date.now()) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              className={cn(
                "cursor-help text-[11px] leading-snug text-muted-foreground underline decoration-dotted underline-offset-2",
                className,
              )}
            />
          }
        >
          {t("executions.autoRetryWaiting")}
        </TooltipTrigger>
        <TooltipContent>{t("executions.autoRetryWaitingTip")}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <span
      className={cn(
        "text-[11px] leading-snug text-muted-foreground tabular-nums",
        className,
      )}
    >
      {t("executions.autoRetryScheduled", {
        time: formatDateTime(item.auto_retry_at, getIntlLocale(i18n.language)),
      })}
    </span>
  );
}
