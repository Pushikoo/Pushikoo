import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Bell,
  CheckCircle2,
  ChevronRight,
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
  AlertSeverityDot,
  AlertStageBadge,
  AlertStatusBadge,
  DeliveryStatusBadge,
} from "@/components/common/StatusBadges";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import {
  formatInstanceLabel,
  parseInstanceLabel,
  shortPluginName,
} from "@/lib/pluginName";
import { toastError } from "@/lib/toastError";
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  getIntlLocale,
} from "@/lib/utils";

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
  const locale = getIntlLocale(i18n.language);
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
  const [expandedAlertIds, setExpandedAlertIds] = useState<Set<string>>(
    () => new Set(),
  );

  const toggleDeliveries = (alertId: string) => {
    setExpandedAlertIds((prev) => {
      const next = new Set(prev);
      if (next.has(alertId)) next.delete(alertId);
      else next.add(alertId);
      return next;
    });
  };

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
        label: formatInstanceLabel(p.plugin_name, p.identifier),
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
    } catch (err) {
      toastError(err, "common.actionFailed", t);
    }
  };

  const handleResolveConfirm = async () => {
    if (!resolvingAlert) return;
    try {
      await resolveAlert.mutateAsync(resolvingAlert.id);
      toast.add({ title: t("alerts.resolvedSuccess"), type: "success" });
      setResolvingAlert(null);
    } catch (err) {
      toastError(err, "common.actionFailed", t);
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
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  // ALT-3: No success toast on inline switch/select update; only error toast on failure
  const handleUpdateRecipient = async (
    instanceId: string,
    patch: {
      min_severity?: AlertRecipientMinSeverity;
      notify_resolved?: boolean;
    },
  ) => {
    try {
      await updateRecipient.mutateAsync({ instanceId, patch });
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  const handleRemoveRecipient = async () => {
    if (!removingRecipient) return;
    try {
      await removeRecipient.mutateAsync(removingRecipient.instance_id);
      toast.add({ title: t("alerts.recipientRemoved"), type: "success" });
      setRemovingRecipient(null);
    } catch (err) {
      toastError(err, "common.deleteFailed", t);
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
                size="default"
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
                  className="h-9 w-36 rounded-md bg-card"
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
          <Card className="gap-0 py-0">
            {alertsQuery.isLoading ? (
              <TableSkeleton rows={4} cols={4} />
            ) : alertsQuery.isError ? (
              <ErrorState
                error={alertsQuery.error}
                onRetry={() => void alertsQuery.refetch()}
              />
            ) : alerts.length === 0 ? (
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
            ) : (
              <>
                <div className="flex flex-col divide-y divide-border/70">
                  {alerts.map((alert) => {
                    const deliveries = alert.deliveries ?? [];
                    const deliveryCount = Math.max(
                      alert.delivery_count ?? 0,
                      deliveries.length,
                    );
                    const hiddenDeliveryCount =
                      deliveryCount - deliveries.length;
                    const expanded = expandedAlertIds.has(alert.id);
                    const metaParts: string[] = [
                      t(`alerts.kind.${alert.kind}`),
                      t("alerts.duration", {
                        duration: formatAlertDuration(
                          alert.created_at,
                          alert.resolved_at,
                          t,
                        ),
                      }),
                    ];
                    if (alert.occurrence_count > 1) {
                      metaParts.push(
                        t("alerts.occurrences", {
                          count: alert.occurrence_count,
                        }),
                      );
                    }
                    if (alert.plugin_name) {
                      metaParts.push(shortPluginName(alert.plugin_name));
                    }

                    return (
                      <div key={alert.id} className="flex flex-col gap-2.5 p-4">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <AlertSeverityDot severity={alert.severity} />
                              <h3 className="text-sm font-semibold">
                                {alert.title}
                              </h3>
                              <span
                                className="text-xs text-muted-foreground tabular-nums"
                                title={formatDateTime(
                                  alert.last_occurred_at,
                                  locale,
                                )}
                              >
                                {formatRelativeTime(
                                  alert.last_occurred_at,
                                  locale,
                                )}
                              </span>
                              {alert.status === "resolved" && (
                                <AlertStatusBadge status={alert.status} />
                              )}
                            </div>

                            <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
                              {alert.message}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                              {metaParts.map((part, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-2"
                                >
                                  {idx > 0 && (
                                    <span className="opacity-40">·</span>
                                  )}
                                  <span>{part}</span>
                                </span>
                              ))}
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

                        {deliveryCount > 0 && (
                          <Collapsible
                            open={expanded}
                            onOpenChange={() => toggleDeliveries(alert.id)}
                          >
                            <CollapsibleTrigger
                              render={
                                <button
                                  type="button"
                                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                                />
                              }
                            >
                              <ChevronRight
                                className={cn(
                                  "size-3.5 transition-transform",
                                  expanded && "rotate-90",
                                )}
                                aria-hidden="true"
                              />
                              <span className="tabular-nums">
                                {t("alerts.notifiedCount", {
                                  count: deliveryCount,
                                })}
                              </span>
                            </CollapsibleTrigger>

                            <CollapsibleContent className="pt-2">
                              {hiddenDeliveryCount > 0 && (
                                <p className="mb-1.5 text-xs text-muted-foreground tabular-nums">
                                  {t("alerts.deliveriesTruncated", {
                                    shown: deliveries.length,
                                    total: deliveryCount,
                                    earlier: hiddenDeliveryCount,
                                  })}
                                </p>
                              )}
                              <div className="flex flex-col divide-y divide-border/70 border-l-2 border-border pl-3">
                                {deliveries.map((del) => {
                                  const recParsed = parseInstanceLabel(
                                    del.recipient_label,
                                  );
                                  return (
                                    <div
                                      key={del.id}
                                      className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                                    >
                                      <div className="flex min-w-0 flex-col gap-0.5">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <AlertStageBadge stage={del.stage} />
                                          <DeliveryStatusBadge
                                            status={del.status}
                                          />
                                          <Tooltip>
                                            <TooltipTrigger
                                              render={
                                                <span className="truncate text-xs font-medium" />
                                              }
                                            >
                                              {recParsed.display}
                                            </TooltipTrigger>
                                            <TooltipContent>
                                              {recParsed.fullLabel}
                                            </TooltipContent>
                                          </Tooltip>
                                          <span className="text-xs text-muted-foreground tabular-nums">
                                            {t("alerts.attempts", {
                                              count: del.attempts,
                                            })}
                                          </span>
                                        </div>
                                        {del.sent_at && (
                                          <span className="text-xs text-muted-foreground tabular-nums">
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
                                            <span className="text-xs text-muted-foreground tabular-nums">
                                              {t("alerts.nextRetry", {
                                                time: formatDateTime(
                                                  del.next_retry_at,
                                                  locale,
                                                ),
                                              })}
                                            </span>
                                          )}
                                        {del.last_error && (
                                          <span className="text-xs text-destructive">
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
                                  );
                                })}
                              </div>
                            </CollapsibleContent>
                          </Collapsible>
                        )}
                      </div>
                    );
                  })}
                </div>

                <PaginationBar
                  page={pagination.page}
                  pageSize={pagination.pageSize}
                  total={alertsTotal}
                  disabled={alertsQuery.isFetching}
                  onPageChange={pagination.setPage}
                  onPageSizeChange={pagination.setPageSize}
                />
              </>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="recipients">
          <div className="flex flex-col gap-3.5">
            <Alert variant="info">
              <Info />
              <AlertDescription>{t("alerts.infoOnlyNotice")}</AlertDescription>
            </Alert>

            <Card className="gap-0 py-0">
              <CardContent className="flex flex-col gap-5 p-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_11rem_auto_auto] lg:items-end">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="alert-add-pusher" className="text-xs">
                      {t("alerts.selectPusherLabel")}
                    </Label>
                    <Select
                      items={pusherItems}
                      value={selectedPusher}
                      onValueChange={(v) => setSelectedPusher(v)}
                      disabled={availablePushers.length === 0}
                    >
                      <SelectTrigger
                        id="alert-add-pusher"
                        className="h-9"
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
                              <span className="text-xs">{item.label}</span>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="alert-add-min-severity" className="text-xs">
                      {t("alerts.minSeverityLabel")}
                    </Label>
                    <Select
                      items={minSeverityItems}
                      value={newMinSeverity}
                      onValueChange={(v) =>
                        v && setNewMinSeverity(v as AlertRecipientMinSeverity)
                      }
                    >
                      <SelectTrigger
                        id="alert-add-min-severity"
                        className="h-9"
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
                  </div>

                  <div className="flex h-9 items-center gap-2">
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

                  <Button
                    size="default"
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
                  <div className="overflow-hidden rounded-lg border border-border">
                    <div className="hidden grid-cols-[minmax(0,1fr)_9.5rem_7rem_2.5rem] items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid">
                      <span>{t("alerts.selectPusherLabel")}</span>
                      <span>{t("alerts.minSeverityLabel")}</span>
                      <span className="text-center">
                        {t("alerts.notifyResolvedLabel")}
                      </span>
                      <span />
                    </div>
                    <div className="flex flex-col divide-y divide-border/70">
                      {(recipientsQuery.data ?? []).map((rec) => (
                        <div
                          key={rec.instance_id}
                          className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9.5rem_7rem_2.5rem] sm:items-center"
                        >
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="text-sm font-medium">
                              {rec.identifier}
                            </span>
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className="w-fit max-w-full truncate text-xs text-muted-foreground" />
                                }
                              >
                                {shortPluginName(rec.plugin_name)}
                              </TooltipTrigger>
                              <TooltipContent>{rec.plugin_name}</TooltipContent>
                            </Tooltip>
                          </div>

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
                              className="h-8 w-full text-xs"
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

                          <div className="flex items-center gap-2 sm:justify-center">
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
                              className="cursor-pointer text-xs font-normal text-muted-foreground sm:hidden"
                            >
                              {t("alerts.notifyResolvedLabel")}
                            </Label>
                          </div>

                          <div className="flex justify-end">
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
                              <TooltipContent>
                                {t("common.remove")}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* ALT-1: Resolve uses default (non-destructive) variant */}
      <ConfirmDialog
        open={Boolean(resolvingAlert)}
        onOpenChange={(open) => !open && setResolvingAlert(null)}
        title={t("alerts.resolveConfirmTitle")}
        description={t("alerts.resolveConfirmDesc")}
        confirmLabel={t("alerts.resolveAction")}
        loading={resolveAlert.isPending}
        onConfirm={handleResolveConfirm}
      />

      {/* Destructive remove explicitly passes variant="destructive" */}
      <ConfirmDialog
        open={Boolean(removingRecipient)}
        onOpenChange={(open) => !open && setRemovingRecipient(null)}
        variant="destructive"
        title={t("alerts.removeRecipientTitle", {
          name: removingRecipient
            ? formatInstanceLabel(
                removingRecipient.plugin_name,
                removingRecipient.identifier,
              )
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
