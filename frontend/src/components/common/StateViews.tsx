import React from "react";
import { AlertCircle, Construction, Inbox } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getErrorMessage, isNotImplementedError } from "@/api/errors";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  badge,
  actions,
  className,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 pb-5 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-[-0.025em] sm:text-[22px]">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

export function LoadingState({
  label,
  className,
}: {
  label?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 py-12 text-muted-foreground",
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <Spinner className="size-4 text-primary" />
      <span className="text-sm">{label ?? t("common.loading")}</span>
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="flex flex-col divide-y" role="status" aria-live="polite">
      <div className="flex items-center gap-4 px-4 py-3">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton
            key={i}
            className={cn("h-3.5", i === 0 ? "w-36" : i === cols - 1 ? "ml-auto w-16" : "w-20")}
          />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-44 max-w-full" />
            <Skeleton className="h-3 w-28 max-w-full" />
          </div>
          {Array.from({ length: Math.max(0, cols - 2) }).map((_, c) => (
            <Skeleton key={c} className="hidden h-5 w-16 sm:block" />
          ))}
          <Skeleton className="ml-auto h-7 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <TableSkeleton rows={5} cols={5} />
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title?: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Empty className={cn("py-12", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon ?? <Inbox />}</EmptyMedia>
        <EmptyTitle>{title ?? t("common.empty")}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

export function ErrorState({
  title,
  message,
  error,
  onRetry,
  className,
}: {
  title?: string;
  message?: string;
  error?: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const notImplemented = isNotImplementedError(error);

  if (notImplemented) {
    return (
      <Empty className={cn("py-12", className)} role="status">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="bg-info/14 text-info">
            <Construction />
          </EmptyMedia>
          <EmptyTitle>{t("common.notImplementedTitle")}</EmptyTitle>
          <EmptyDescription>{t("common.notImplementedHint")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <Empty className={cn("py-12", className)} role="alert">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="bg-destructive/12 text-destructive">
          <AlertCircle />
        </EmptyMedia>
        <EmptyTitle>{title ?? t("common.error")}</EmptyTitle>
        <EmptyDescription>
          {message ??
            (error
              ? getErrorMessage(error, t("common.errorHint"))
              : t("common.errorHint"))}
        </EmptyDescription>
      </EmptyHeader>
      {onRetry && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
