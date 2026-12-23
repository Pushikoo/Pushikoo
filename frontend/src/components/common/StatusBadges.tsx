import { useTranslation } from "react-i18next";
import { Download, Send, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  AlertDeliveryStatus,
  AlertSeverity,
  AlertStage,
  AlertStatus,
  FlowItemStatus,
  FlowRunStatus,
  NodeExecutionStatus,
  NodeSnapshotStatus,
  PluginRole,
  PluginStatus,
  PushDeliveryStatus,
} from "@/api/types";

export function PluginStatusBadge({ status }: { status: PluginStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "online"
      ? "success"
      : status === "offline"
        ? "destructive"
        : status === "incompatible"
          ? "warning"
          : "muted";
  const dotColor =
    status === "online"
      ? "bg-success"
      : status === "offline"
        ? "bg-destructive"
        : status === "incompatible"
          ? "bg-warning"
          : "bg-muted-foreground";

  return (
    <Badge variant={variant}>
      <span className={cn("inline-flex size-1.5 shrink-0 rounded-full", dotColor)} aria-hidden="true" />
      {t(`plugins.status.${status}`)}
    </Badge>
  );
}

export function RoleIcon({ role, className }: { role: PluginRole; className?: string }) {
  if (role === "getter") return <Download className={className} aria-hidden="true" />;
  if (role === "processer") return <SlidersHorizontal className={className} aria-hidden="true" />;
  return <Send className={className} aria-hidden="true" />;
}

export function RoleBadge({ role }: { role: PluginRole }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <RoleIcon role={role} />
      {t(`roles.${role}`)}
    </Badge>
  );
}

export function RunStatusBadge({ status }: { status: FlowRunStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "completed"
      ? "success"
      : status === "running"
        ? "info"
        : status === "failed"
          ? "destructive"
          : status === "uncertain"
            ? "warning"
            : "muted";
  return <Badge variant={variant}>{t(`executions.runStatus.${status}`)}</Badge>;
}

export function ItemStatusBadge({ status }: { status: FlowItemStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "done"
      ? "success"
      : status === "pending"
        ? "info"
        : status === "failed"
          ? "destructive"
          : status === "uncertain"
            ? "warning"
            : "muted";
  return <Badge variant={variant}>{t(`executions.itemStatus.${status}`)}</Badge>;
}

export function NodeStatusBadge({ status }: { status: NodeExecutionStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "success"
      ? "success"
      : status === "running"
        ? "info"
        : status === "failed"
          ? "destructive"
          : status === "uncertain"
            ? "warning"
            : "muted";
  return <Badge variant={variant}>{t(`executions.nodeStatus.${status}`)}</Badge>;
}

export function NodeSnapshotStatusBadge({ status }: { status: NodeSnapshotStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "ok"
      ? "success"
      : status === "dry_run"
        ? "outline"
        : status === "dropped"
          ? "muted"
          : status === "uncertain"
            ? "warning"
            : "destructive";
  const labelKey =
    status === "ok"
      ? "executions.nodeStatus.success"
      : status === "dry_run"
        ? "executions.pushStatus.dry_run"
        : status === "dropped"
          ? "executions.itemStatus.dropped"
          : status === "uncertain"
            ? "executions.itemStatus.uncertain"
            : "executions.itemStatus.failed";
  return <Badge variant={variant}>{t(labelKey)}</Badge>;
}

export function DeliveryStatusBadge({ status }: { status: AlertDeliveryStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "sent"
      ? "success"
      : status === "dry_run"
        ? "outline"
        : status === "pending"
          ? "info"
          : "destructive";
  return (
    <Badge variant={variant}>{t(`alerts.deliveryStatus.${status}`)}</Badge>
  );
}

export function AlertSeverityBadge({ severity }: { severity: AlertSeverity }) {
  const { t } = useTranslation();
  const variant =
    severity === "critical"
      ? "destructive"
      : severity === "normal"
        ? "warning"
        : "info";
  return (
    <Badge variant={variant}>{t(`alerts.severity.${severity}`)}</Badge>
  );
}

export function AlertSeverityDot({
  severity,
  className,
}: {
  severity: AlertSeverity;
  className?: string;
}) {
  const { t } = useTranslation();
  const color =
    severity === "critical"
      ? "bg-destructive"
      : severity === "normal"
        ? "bg-warning"
        : "bg-info";
  return (
    <span
      className={cn("inline-block size-2 shrink-0 rounded-full", color, className)}
      title={t(`alerts.severity.${severity}`)}
      aria-label={t(`alerts.severity.${severity}`)}
    />
  );
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === "open" ? "outline" : "success"}>
      {t(`alerts.status.${status}`)}
    </Badge>
  );
}

export function AlertStageBadge({ stage }: { stage: AlertStage }) {
  const { t } = useTranslation();
  const variant =
    stage === "escalated"
      ? "destructive"
      : stage === "resolved"
        ? "success"
        : stage === "reminder"
          ? "warning"
          : "muted";
  return <Badge variant={variant}>{t(`alerts.stage.${stage}`)}</Badge>;
}

export function PushDeliveryStatusBadge({ status }: { status: PushDeliveryStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "sent"
      ? "success"
      : status === "dry_run"
        ? "outline"
        : status === "sending" || status === "pending"
          ? "info"
          : status === "uncertain"
            ? "warning"
            : status === "dismissed"
              ? "muted"
              : "destructive";
  return (
    <Badge variant={variant}>{t(`executions.pushStatus.${status}`)}</Badge>
  );
}
