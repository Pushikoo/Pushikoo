import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  Info,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useAddAlertRecipientMutation,
  useAlertRecipientsQuery,
  useAlertsQuery,
  useInstancesQuery,
  useRemoveAlertRecipientMutation,
  useResolveAlertMutation,
  useRetryAlertDeliveryMutation,
  useUpdateAlertRecipientMutation,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";
import type {
  AlertRecipient,
  AlertRecipientMinSeverity,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
} from "@/api/types";
import { PaginationBar } from "@/components/common/PaginationBar";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import {
  AlertSeverityBadge,
  AlertStageBadge,
  AlertStatusBadge,
  DeliveryStatusBadge,
} from "@/components/common/StatusBadges";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useClampPage, usePaginationParams } from "@/hooks/usePaginationParams";
import { formatDateTime, getIntlLocale } from "@/lib/utils";

type StatusFilter = "open" | "all" | "resolved";
type SeverityFilter = "all" | AlertSeverity;

function parseStatusFilter(raw: string | null): StatusFilter {
  if (raw === "all" || raw === "resolved") return raw;
  return "open";
}

function parseSeverityFilter(raw: string | null): SeverityFilter {
  if (raw === "critical" || raw === "normal" || raw === "info") return raw;
  return "all";
}

function formatAlertDuration(
  createdAt: string,
  resolvedAt: string | null,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const startMs = new Date(createdAt).getTime();
  const endMs = resolvedAt ? new Date(resolvedAt).getTime() : Date.now();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return "—";
  const totalMinutes = Math.max(0, Math.floor((endMs - startMs) / 60_000));
  if (totalMinutes < 1) return t("alerts.durationLessThanMinute");
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return t("alerts.durationDaysHours", { days, hours });
  if (hours > 0) return t("alerts.durationHoursMinutes", { hours, minutes });
  return t("alerts.durationMinutes", { minutes });
}

export function AlertsPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusFilter = parseStatusFilter(searchParams.get("status"));
  const severityFilter = parseSeverityFilter(searchParams.get("severity"));
  const activeTab =
    searchParams.get("tab") === "recipients" ? "recipients" : "alerts";

  const pagination = usePaginationParams();
  const alertsQuery = useAlertsQuery({
    status: statusFilter === "all" ? undefined : (statusFilter as AlertStatus),
    severity: severityFilter === "all" ? undefined : severityFilter,
    limit: pagination.limit,
    offset: pagination.offset,
  });
  const alerts = alertsQuery.data?.items ?? [];
  const alertsTotal = alertsQuery.data?.total ?? 0;

  useClampPage(
    pagination.page,
    pagination.pageSize,
    alertsQuery.data?.total,
    !alertsQuery.isLoading && !alertsQuery.isPlaceholderData,
    pagination.setPage,
  );

  const recipientsQuery = useAlertRecipientsQuery();
  const instancesQuery = useInstancesQuery();
  const retryDelivery = useRetryAlertDeliveryMutation();
  const resolveAlert = useResolveAlertMutation();
  const addRecipient = useAddAlertRecipientMutation();
  const updateRecipient = useUpdateAlertRecipientMutation();
  const removeRecipient = useRemoveAlertRecipientMutation();

  const [selectedPusher, setSelectedPusher] = useState<string | null>(null);
  const [newMinSeverity, setNewMinSeverity] =
    useState<AlertRecipientMinSeverity>("normal");
  const [newNotifyResolved, setNewNotifyResolved] = useState(true);
  const [resolvingAlert, setResolvingAlert] = useState<AlertRecord | null>(
    null,
  );
  const [removingRecipient, setRemovingRecipient] =
    useState<AlertRecipient | null>(null);

  const availablePushers = useMemo(() => {
    const addedIds = new Set(
      (recipientsQuery.data ?? []).map((r) => r.instance_id),
    );
    return (instancesQuery.data ?? []).filter(
      (i) => i.plugin_role === "pusher" && !addedIds.has(i.id),
    );
  }, [instancesQuery.data, recipientsQuery.data]);

  const pusherItems = useMemo(
    () =>
      availablePushers.map((p) => ({
        value: p.id,
        label: `${p.plugin_name} / ${p.identifier}`,
      })),
    [availablePushers],
  );

  const severityFilterItems = [
    { value: "all", label: t("alerts.allSeverities") },
    { value: "critical", label: t("alerts.severity.critical") },
    { value: "normal", label: t("alerts.severity.normal") },
    { value: "info", label: t("alerts.severity.info") },
  ];

  const minSeverityItems: {
    value: AlertRecipientMinSeverity;
    label: string;
  }[] = [
    { value: "normal", label: t("alerts.minSeverity.normal") },
    { value: "critical", label: t("alerts.minSeverity.critical") },
  ];

  const handleTabChange = (tab: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === "alerts") next.delete("tab");
        else next.set("tab", tab);
        return next;
      },
      { replace: true },
    );
  };

  const handleStatusChange = (nextStatus: StatusFilter) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextStatus === "open") next.delete("status");
        else next.set("status", nextStatus);
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  };

  const handleSeverityChange = (nextSeverity: SeverityFilter) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextSeverity === "all") next.delete("severity");
        else next.set("severity", nextSeverity);
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  };

  const handleRetry = async (alertId: string, deliveryId: string) => {
    try {
      await retryDelivery.mutateAsync({ alertId, deliveryId });
      toast.add({ title: t("alerts.retrySuccess"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleResolveConfirm = async () => {
    if (!resolvingAlert) return;
    try {
      await resolveAlert.mutateAsync(resolvingAlert.id);
      toast.add({ title: t("alerts.resolvedSuccess"), type: "success" });
      setResolvingAlert(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleAddRecipient = async () => {
    if (!selectedPusher) return;
    try {
      await addRecipient.mutateAsync({
        instance_id: selectedPusher,
        min_severity: newMinSeverity,
        notify_resolved: newNotifyResolved,
      });
      toast.add({ title: t("alerts.recipientAdded"), type: "success" });
      setSelectedPusher(null);
      setNewMinSeverity("normal");
      setNewNotifyResolved(true);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleUpdateRecipient = async (
    instanceId: string,
    patch: {
      min_severity?: AlertRecipientMinSeverity;
      notify_resolved?: boolean;
    },
  ) => {
    try {
      await updateRecipient.mutateAsync({ instanceId, patch });
      toast.add({ title: t("alerts.recipientUpdated"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleRemoveRecipient = async () => {
    if (!removingRecipient) return;
    try {
      await removeRecipient.mutateAsync(removingRecipient.instance_id);
      toast.add({ title: t("alerts.recipientRemoved"), type: "success" });
      setRemovingRecipient(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("alerts.title")} />

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList>
            <TabsTrigger value="alerts">{t("alerts.tabAlerts")}</TabsTrigger>
            <TabsTrigger value="recipients">
              {t("alerts.tabRecipients")}
            </TabsTrigger>
          </TabsList>

          {activeTab === "alerts" && (
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                aria-label={t("alerts.filterStatus")}
                value={[statusFilter]}
                onValueChange={(vals) => {
                  const v = vals[0];
                  if (v === "open" || v === "all" || v === "resolved") {
                    handleStatusChange(v);
                  }
                }}
              >
                <ToggleGroupItem value="open">
                  {t("alerts.status.open")}
                </ToggleGroupItem>
                <ToggleGroupItem value="all">
                  {t("common.all")}
                </ToggleGroupItem>
                <ToggleGroupItem value="resolved">
                  {t("alerts.status.resolved")}
                </ToggleGroupItem>
              </ToggleGroup>

              <Select
                items={severityFilterItems}
                value={severityFilter}
                onValueChange={(v) =>
                  v && handleSeverityChange(v as SeverityFilter)
                }
              >
                <SelectTrigger
                  className="h-8 w-36 rounded-lg bg-card text-xs"
                  aria-label={t("alerts.filterSeverity")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {severityFilterItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <TabsContent value="alerts">
          {alertsQuery.isLoading ? (
            <Card className="gap-0 py-0">
              <TableSkeleton rows={4} cols={4} />
            </Card>
          ) : alertsQuery.isError ? (
            <Card className="gap-0 py-0">
              <ErrorState
                error={alertsQuery.error}
                onRetry={() => void alertsQuery.refetch()}
              />
            </Card>
          ) : alerts.length === 0 ? (
            <Card className="gap-0 py-0">
              <EmptyState
                icon={<Bell />}
                title={
                  statusFilter === "open" && severityFilter === "all"
                    ? t("alerts.openEmptyTitle")
                    : t("alerts.alertsEmptyTitle")
                }
                description={
                  statusFilter === "open" && severityFilter === "all"
                    ? t("alerts.openEmptyDesc")
                    : undefined
                }
              />
            </Card>
          ) : (
            <div className="flex flex-col gap-3.5">
              {alerts.map((alert) => {
                const deliveries = alert.deliveries ?? [];
                const deliveryCount = Math.max(
                  alert.delivery_count ?? 0,
                  deliveries.length,
                );
                const hiddenDeliveryCount = deliveryCount - deliveries.length;
                const locale = getIntlLocale(i18n.language);

                return (
                  <Card key={alert.id} className="gap-0 py-0">
                    <CardContent className="flex flex-col gap-3 p-4">
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AlertSeverityBadge severity={alert.severity} />
                            <AlertStatusBadge status={alert.status} />
                            <Badge variant="outline">
                              {t(`alerts.kind.${alert.kind}`)}
                            </Badge>
                            {alert.occurrence_count > 1 && (
                              <Badge variant="muted" className="tabular-nums">
                                {t("alerts.occurrences", {
                                  count: alert.occurrence_count,
                                })}
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-[13.5px] font-semibold">
                            {alert.title}
                          </h3>
                          <p className="text-xs leading-relaxed whitespace-pre-line text-muted-foreground">
                            {alert.message}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground/85 tabular-nums">
                            <span>
                              {t("alerts.firstOccurred", {
                                time: formatDateTime(alert.created_at, locale),
                              })}
                            </span>
                            <span className="opacity-40">·</span>
                            <span>
                              {t("alerts.lastOccurred", {
                                time: formatDateTime(
                                  alert.last_occurred_at,
                                  locale,
                                ),
                              })}
                            </span>
                            <span className="opacity-40">·</span>
                            <span>
                              {t("alerts.duration", {
                                duration: formatAlertDuration(
                                  alert.created_at,
                                  alert.resolved_at,
                                  t,
                                ),
                              })}
                            </span>
                            {alert.plugin_name && (
                              <>
                                <span className="opacity-40">·</span>
                                <span>{alert.plugin_name}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {alert.action_url &&
                            (isMockMode() ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  toast.add({
                                    title: t("plugins.uiMockHint", {
                                      url: alert.action_url,
                                    }),
                                    type: "info",
                                  })
                                }
                              >
                                <ExternalLink data-icon="inline-start" />
                                {t("alerts.actionLink")}
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                nativeButton={false}
                                render={
                                  <a
                                    href={alert.action_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  />
                                }
                              >
                                <ExternalLink data-icon="inline-start" />
                                {t("alerts.actionLink")}
                              </Button>
                            ))}

                          {alert.status === "open" && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={resolveAlert.isPending}
                              onClick={() => setResolvingAlert(alert)}
                            >
                              <CheckCircle2 data-icon="inline-start" />
                              {t("alerts.resolveAction")}
                            </Button>
                          )}
                        </div>
                      </div>

                      <Separator className="bg-border/70" />

                      <div className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium text-muted-foreground">
                            {t("alerts.deliveries")}
                            {deliveryCount > 0 && (
                              <span className="ml-1.5 font-mono text-[11px] tabular-nums">
                                ({deliveryCount})
                              </span>
                            )}
                          </span>
                          {hiddenDeliveryCount > 0 && (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              {t("alerts.deliveriesTruncated", {
                                shown: deliveries.length,
                                total: deliveryCount,
                                earlier: hiddenDeliveryCount,
                              })}
                            </span>
                          )}
                        </div>
                        {deliveries.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {t("alerts.noDeliveries")}
                          </p>
                        ) : (
                          <div className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70 bg-muted/20">
                            {deliveries.map((del) => (
                              <div
                                key={del.id}
                                className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="flex min-w-0 flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <AlertStageBadge stage={del.stage} />
                                    <DeliveryStatusBadge status={del.status} />
                                    <span className="truncate font-mono text-xs font-medium">
                                      {del.recipient_label}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground tabular-nums">
                                      {t("alerts.attempts", {
                                        count: del.attempts,
                                      })}
                                    </span>
                                  </div>
                                  {del.sent_at && (
                                    <span className="text-[11px] text-muted-foreground tabular-nums">
                                      {t("alerts.sentAt", {
                                        time: formatDateTime(
                                          del.sent_at,
                                          locale,
                                        ),
                                      })}
                                    </span>
                                  )}
                                  {del.status !== "sent" &&
                                    del.next_retry_at && (
                                      <span className="text-[11px] text-muted-foreground tabular-nums">
                                        {t("alerts.nextRetry", {
                                          time: formatDateTime(
                                            del.next_retry_at,
                                            locale,
                                          ),
                                        })}
                                      </span>
                                    )}
                                  {del.last_error && (
                                    <span className="font-mono text-[11px] text-destructive">
                                      {del.last_error}
                                    </span>
                                  )}
                                </div>
                                {del.status !== "sent" && (
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    className="shrink-0"
                                    disabled={retryDelivery.isPending}
                                    onClick={() =>
                                      void handleRetry(alert.id, del.id)
                                    }
                                  >
                                    <RotateCcw data-icon="inline-start" />
                                    {t("alerts.retryDelivery")}
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}

              <Card className="gap-0 overflow-hidden py-0">
                <PaginationBar
                  className="border-t-0"
                  page={pagination.page}
                  pageSize={pagination.pageSize}
                  total={alertsTotal}
                  disabled={alertsQuery.isFetching}
                  onPageChange={pagination.setPage}
                  onPageSizeChange={pagination.setPageSize}
                />
              </Card>
            </div>
          )}
        </TabsContent>

        <TabsContent value="recipients">
          <div className="flex flex-col gap-3.5">
            <Alert variant="info">
              <Info />
              <AlertDescription>{t("alerts.infoOnlyNotice")}</AlertDescription>
            </Alert>

            <Card className="gap-0 py-0">
              <CardContent className="flex flex-col gap-4 p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                  <Select
                    items={pusherItems}
                    value={selectedPusher}
                    onValueChange={(v) => setSelectedPusher(v)}
                    disabled={availablePushers.length === 0}
                  >
                    <SelectTrigger
                      className="lg:max-w-xs"
                      aria-label={t("alerts.selectPusherLabel")}
                    >
                      <SelectValue
                        placeholder={
                          availablePushers.length === 0
                            ? t("alerts.allPushersAdded")
                            : t("alerts.selectPusherPlaceholder")
                        }
                      />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {pusherItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            <span className="font-mono text-xs">
                              {item.label}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  <div className="flex flex-wrap items-center gap-3">
                    <Select
                      items={minSeverityItems}
                      value={newMinSeverity}
                      onValueChange={(v) =>
                        v && setNewMinSeverity(v as AlertRecipientMinSeverity)
                      }
                    >
                      <SelectTrigger
                        className="w-36"
                        aria-label={t("alerts.minSeverityLabel")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {minSeverityItems.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>

                    <div className="flex items-center gap-2">
                      <Switch
                        id="new-recipient-notify-resolved"
                        checked={newNotifyResolved}
                        onCheckedChange={setNewNotifyResolved}
                      />
                      <Label
                        htmlFor="new-recipient-notify-resolved"
                        className="cursor-pointer text-xs font-normal whitespace-nowrap"
                      >
                        {t("alerts.notifyResolvedLabel")}
                      </Label>
                    </div>
                  </div>

                  <Button
                    size="sm"
                    className="w-fit"
                    disabled={!selectedPusher || addRecipient.isPending}
                    onClick={() => void handleAddRecipient()}
                  >
                    {addRecipient.isPending ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Plus data-icon="inline-start" />
                    )}
                    {t("alerts.addRecipient")}
                  </Button>
                </div>

                {recipientsQuery.isLoading ? (
                  <TableSkeleton rows={3} cols={2} />
                ) : (recipientsQuery.data ?? []).length === 0 ? (
                  <EmptyState
                    icon={<Bell />}
                    title={t("alerts.recipientsEmptyTitle")}
                    description={t("alerts.recipientsEmptyDesc")}
                  />
                ) : (
                  <div className="flex flex-col divide-y divide-border/70 rounded-lg border border-border/70">
                    {(recipientsQuery.data ?? []).map((rec) => (
                      <div
                        key={rec.instance_id}
                        className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-medium">
                            {rec.identifier}
                          </span>
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {rec.plugin_name}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <Select
                            items={minSeverityItems}
                            value={rec.min_severity}
                            disabled={updateRecipient.isPending}
                            onValueChange={(v) => {
                              if (v === "normal" || v === "critical") {
                                void handleUpdateRecipient(rec.instance_id, {
                                  min_severity: v,
                                });
                              }
                            }}
                          >
                            <SelectTrigger
                              size="sm"
                              className="h-8 w-36 text-xs"
                              aria-label={`${rec.identifier} ${t("alerts.minSeverityLabel")}`}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                {minSeverityItems.map((item) => (
                                  <SelectItem
                                    key={item.value}
                                    value={item.value}
                                  >
                                    {item.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>

                          <div className="flex items-center gap-2">
                            <Switch
                              id={`rec-resolved-${rec.instance_id}`}
                              checked={rec.notify_resolved}
                              disabled={updateRecipient.isPending}
                              aria-label={`${rec.identifier} ${t("alerts.notifyResolvedLabel")}`}
                              onCheckedChange={(checked) =>
                                void handleUpdateRecipient(rec.instance_id, {
                                  notify_resolved: checked,
                                })
                              }
                            />
                            <Label
                              htmlFor={`rec-resolved-${rec.instance_id}`}
                              className="cursor-pointer text-xs font-normal whitespace-nowrap text-muted-foreground"
                            >
                              {t("alerts.notifyResolvedLabel")}
                            </Label>
                          </div>

                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("common.remove")}
                                  onClick={() => setRemovingRecipient(rec)}
                                />
                              }
                            >
                              <Trash2 className="text-muted-foreground hover:text-destructive" />
                            </TooltipTrigger>
                            <TooltipContent>{t("common.remove")}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={Boolean(resolvingAlert)}
        onOpenChange={(open) => !open && setResolvingAlert(null)}
        title={t("alerts.resolveConfirmTitle")}
        description={t("alerts.resolveConfirmDesc")}
        confirmLabel={t("alerts.resolveAction")}
        loading={resolveAlert.isPending}
        onConfirm={handleResolveConfirm}
      />

      <ConfirmDialog
        open={Boolean(removingRecipient)}
        onOpenChange={(open) => !open && setRemovingRecipient(null)}
        title={t("alerts.removeRecipientTitle", {
          name: removingRecipient
            ? `${removingRecipient.plugin_name} / ${removingRecipient.identifier}`
            : "",
        })}
        description={t("alerts.removeRecipientDesc")}
        confirmLabel={t("common.remove")}
        loading={removeRecipient.isPending}
        onConfirm={handleRemoveRecipient}
      />
    </div>
  );
}
