import { useTranslation } from "react-i18next";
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
      <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
        {status === "online" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-45 [animation-duration:2.8s] motion-reduce:hidden" />
        )}
        <span className={cn("relative inline-flex size-1.5 rounded-full", dotColor)} />
      </span>
      {t(`plugins.status.${status}`)}
    </Badge>
  );
}

export function RoleBadge({ role }: { role: PluginRole }) {
  const { t } = useTranslation();
  const variant =
    role === "getter" ? "info" : role === "processer" ? "secondary" : "default";
  return <Badge variant={variant}>{t(`roles.${role}`)}</Badge>;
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
            : status === "dropped" || status === "dismissed"
              ? "muted"
              : "default";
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
            : status === "baseline"
              ? "default"
              : "muted";
  return <Badge variant={variant}>{t(`executions.nodeStatus.${status}`)}</Badge>;
}

export function DeliveryStatusBadge({ status }: { status: AlertDeliveryStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "sent"
      ? "success"
      : status === "dry_run"
        ? "info"
        : status === "pending"
          ? "warning"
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

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === "open" ? "warning" : "success"}>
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
          : "secondary";
  return <Badge variant={variant}>{t(`alerts.stage.${stage}`)}</Badge>;
}

export function PushDeliveryStatusBadge({ status }: { status: PushDeliveryStatus }) {
  const { t } = useTranslation();
  const variant =
    status === "sent"
      ? "success"
      : status === "dry_run"
        ? "info"
        : status === "sending" || status === "pending"
          ? "secondary"
          : status === "uncertain"
            ? "warning"
            : status === "dismissed"
              ? "muted"
              : "destructive";
  return (
    <Badge variant={variant}>{t(`executions.pushStatus.${status}`)}</Badge>
  );
}
