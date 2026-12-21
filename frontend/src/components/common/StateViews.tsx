import React from "react";
import { Loader2, AlertCircle, Inbox, Construction } from "lucide-react";
import { isNotImplementedError, getErrorMessage } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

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
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between pb-5",
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="text-sm text-muted-foreground max-w-3xl">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
        "flex flex-col items-center justify-center gap-2.5 py-14 text-muted-foreground",
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <span className="text-sm">{label ?? t("common.loading")}</span>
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
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 py-14 px-6 text-center",
        className,
      )}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground mb-1">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <h3 className="text-sm font-medium text-foreground">
        {title ?? t("common.empty")}
      </h3>
      {description && (
        <p className="text-xs text-muted-foreground max-w-sm">{description}</p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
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
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-2 py-14 px-6 text-center",
          className,
        )}
        role="status"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-info/12 text-info mb-1">
          <Construction className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-medium text-foreground">
          {t("common.notImplementedTitle")}
        </h3>
        <p className="text-xs text-muted-foreground max-w-sm">
          {t("common.notImplementedHint")}
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 py-14 px-6 text-center",
        className,
      )}
      role="alert"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/12 text-destructive mb-1">
        <AlertCircle className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-medium text-foreground">
        {title ?? t("common.error")}
      </h3>
      <p className="text-xs text-muted-foreground max-w-sm">
        {message ?? (error ? getErrorMessage(error, t("common.errorHint")) : t("common.errorHint"))}
      </p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-3">
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}
