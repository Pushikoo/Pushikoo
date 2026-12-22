import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bell, ExternalLink, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useAddAlertRecipientMutation,
  useAlertRecipientsQuery,
  useAlertsQuery,
  useInstancesQuery,
  useRemoveAlertRecipientMutation,
  useRetryAlertDeliveryMutation,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";
import type { AlertRecipient } from "@/api/types";
import { PaginationBar } from "@/components/common/PaginationBar";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { useClampPage, usePaginationParams } from "@/hooks/usePaginationParams";
import { DeliveryStatusBadge } from "@/components/common/StatusBadges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatDateTime, getIntlLocale } from "@/lib/utils";

export function AlertsPage() {
  const { t, i18n } = useTranslation();
  const pagination = usePaginationParams();
  const alertsQuery = useAlertsQuery({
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
  const addRecipient = useAddAlertRecipientMutation();
  const removeRecipient = useRemoveAlertRecipientMutation();

  const [selectedPusher, setSelectedPusher] = useState<string | null>(null);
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

  const handleRetry = async (alertId: string, deliveryId: string) => {
    try {
      await retryDelivery.mutateAsync({ alertId, deliveryId });
      toast.add({ title: t("alerts.retrySuccess"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleAddRecipient = async () => {
    if (!selectedPusher) return;
    try {
      await addRecipient.mutateAsync({
        instance_id: selectedPusher,
        min_severity: "normal",
        notify_resolved: true,
      });
      toast.add({ title: t("alerts.recipientAdded"), type: "success" });
      setSelectedPusher(null);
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

      <Tabs defaultValue="alerts">
        <TabsList>
          <TabsTrigger value="alerts">{t("alerts.tabAlerts")}</TabsTrigger>
          <TabsTrigger value="recipients">
            {t("alerts.tabRecipients")}
          </TabsTrigger>
        </TabsList>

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
                title={t("alerts.alertsEmptyTitle")}
              />
            </Card>
          ) : (
            <div className="flex flex-col gap-3.5">
              {alerts.map((alert) => {
                const isCritical =
                  alert.kind === "duplicate_instance" ||
                  alert.kind === "plugin_offline";
                return (
                  <Card
                    key={alert.id}
                    className="gap-0 py-0"
                  >
                    <CardContent className="flex flex-col gap-3 p-4">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant={isCritical ? "destructive" : "warning"}
                            >
                              {t(`alerts.kind.${alert.kind}`)}
                            </Badge>
                            <h3 className="text-[13.5px] font-semibold">
                              {alert.title}
                            </h3>
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {alert.message}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground/85 tabular-nums">
                            <span>
                              {formatDateTime(
                                alert.created_at,
                                getIntlLocale(i18n.language),
                              )}
                            </span>
                            {alert.plugin_name && (
                              <>
                                <span className="opacity-40">·</span>
                                <span>{alert.plugin_name}</span>
                              </>
                            )}
                          </div>
                        </div>
                        {alert.action_url &&
                          (isMockMode() ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0"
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
                              className="shrink-0"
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
                      </div>

                      <Separator className="bg-border/70" />

                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11.5px] font-medium text-muted-foreground">
                          {t("alerts.deliveries")}
                        </span>
                        {(alert.deliveries ?? []).length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {t("alerts.noDeliveries")}
                          </p>
                        ) : (
                          <div className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70 bg-muted/20">
                            {(alert.deliveries ?? []).map((del) => (
                              <div
                                key={del.id}
                                className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="flex min-w-0 flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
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
                                          getIntlLocale(i18n.language),
                                        ),
                                      })}
                                    </span>
                                  )}
                                  {del.status !== "sent" && del.next_retry_at && (
                                    <span className="text-[11px] text-muted-foreground tabular-nums">
                                      {t("alerts.nextRetry", {
                                        time: formatDateTime(
                                          del.next_retry_at,
                                          getIntlLocale(i18n.language),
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
          <Card className="gap-0 py-0">
            <CardContent className="flex flex-col gap-4 p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Select
                  items={pusherItems}
                  value={selectedPusher}
                  onValueChange={(v) => setSelectedPusher(v)}
                  disabled={availablePushers.length === 0}
                >
                  <SelectTrigger className="sm:max-w-sm">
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
                <Button
                  size="sm"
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
                <div className="flex flex-col divide-y rounded-lg border">
                  {(recipientsQuery.data ?? []).map((rec) => (
                    <div
                      key={rec.instance_id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium">
                          {rec.identifier}
                        </span>
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {rec.plugin_name}
                        </span>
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
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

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
