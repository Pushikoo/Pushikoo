import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bell,
  ExternalLink,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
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
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { DeliveryStatusBadge } from "@/components/common/StatusBadges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDateTime } from "@/lib/utils";

export function AlertsPage() {
  const { t, i18n } = useTranslation();
  const alertsQuery = useAlertsQuery();
  const recipientsQuery = useAlertRecipientsQuery();
  const instancesQuery = useInstancesQuery();
  const retryDelivery = useRetryAlertDeliveryMutation();
  const addRecipient = useAddAlertRecipientMutation();
  const removeRecipient = useRemoveAlertRecipientMutation();

  const [selectedPusher, setSelectedPusher] = useState("");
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

  const handleRetry = async (alertId: string, deliveryId: string) => {
    try {
      await retryDelivery.mutateAsync({ alertId, deliveryId });
      toast.success(t("alerts.retrySuccess"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleAddRecipient = async () => {
    if (!selectedPusher) return;
    try {
      await addRecipient.mutateAsync(selectedPusher);
      toast.success(t("alerts.recipientAdded"));
      setSelectedPusher("");
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleRemoveRecipient = async () => {
    if (!removingRecipient) return;
    try {
      await removeRecipient.mutateAsync(removingRecipient.instance_id);
      toast.success(t("alerts.recipientRemoved"));
      setRemovingRecipient(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("alerts.title")}
        description={t("alerts.subtitle")}
      />

      <Tabs defaultValue="alerts">
        <TabsList>
          <TabsTrigger value="alerts">{t("alerts.tabAlerts")}</TabsTrigger>
          <TabsTrigger value="recipients">
            {t("alerts.tabRecipients")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="alerts">
          {alertsQuery.isLoading ? (
            <Card>
              <LoadingState />
            </Card>
          ) : alertsQuery.isError ? (
            <Card>
              <ErrorState error={alertsQuery.error} onRetry={() => void alertsQuery.refetch()} />
            </Card>
          ) : (alertsQuery.data ?? []).length === 0 ? (
            <Card>
              <EmptyState
                icon={<Bell className="h-5 w-5" />}
                title={t("alerts.alertsEmptyTitle")}
                description={t("alerts.alertsEmptyDesc")}
              />
            </Card>
          ) : (
            <div className="space-y-4">
              {(alertsQuery.data ?? []).map((alert) => (
                <Card key={alert.id}>
                  <CardContent className="p-5 space-y-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={
                              alert.kind === "duplicate_instance" ||
                              alert.kind === "plugin_offline"
                                ? "destructive"
                                : "warning"
                            }
                          >
                            {t(`alerts.kind.${alert.kind}`)}
                          </Badge>
                          <h3 className="text-sm font-semibold">
                            {alert.title}
                          </h3>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {alert.message}
                        </p>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {formatDateTime(
                            alert.created_at,
                            i18n.language === "en" ? "en-US" : "zh-CN",
                          )}
                          {alert.plugin_name ? ` · ${alert.plugin_name}` : ""}
                        </div>
                      </div>
                      {alert.action_url && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="shrink-0"
                          onClick={
                            isMockMode()
                              ? () =>
                                  toast.info(
                                    t("plugins.uiMockHint", {
                                      url: alert.action_url,
                                    }),
                                  )
                              : undefined
                          }
                          asChild={!isMockMode()}
                        >
                          {isMockMode() ? (
                            <>
                              <ExternalLink className="h-3.5 w-3.5" />
                              {t("alerts.actionLink")}
                            </>
                          ) : (
                            <a
                              href={alert.action_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              {t("alerts.actionLink")}
                            </a>
                          )}
                        </Button>
                      )}
                    </div>

                    <div className="space-y-2 border-t pt-3">
                      <div className="text-xs font-medium text-muted-foreground">
                        {t("alerts.deliveries")}
                      </div>
                      {(alert.deliveries ?? []).length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {t("alerts.noDeliveries")}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {(alert.deliveries ?? []).map((del) => (
                            <div
                              key={del.id}
                              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border bg-muted/20 px-3 py-2"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <DeliveryStatusBadge status={del.status} />
                                  <span className="text-xs font-mono font-medium truncate">
                                    {del.recipient_label}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {t("alerts.attempts", {
                                      count: del.attempts,
                                    })}
                                  </span>
                                </div>
                                {del.sent_at && (
                                  <div className="text-[11px] text-muted-foreground">
                                    {t("alerts.sentAt", {
                                      time: formatDateTime(
                                        del.sent_at,
                                        i18n.language === "en"
                                          ? "en-US"
                                          : "zh-CN",
                                      ),
                                    })}
                                  </div>
                                )}
                                {del.status !== "sent" && del.next_retry_at && (
                                  <div className="text-[11px] text-muted-foreground">
                                    {t("alerts.nextRetry", {
                                      time: formatDateTime(
                                        del.next_retry_at,
                                        i18n.language === "en"
                                          ? "en-US"
                                          : "zh-CN",
                                      ),
                                    })}
                                  </div>
                                )}
                                {del.last_error && (
                                  <div className="text-[11px] font-mono text-destructive">
                                    {del.last_error}
                                  </div>
                                )}
                              </div>
                              {del.status !== "sent" && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2.5 text-xs shrink-0"
                                  disabled={retryDelivery.isPending}
                                  onClick={() =>
                                    void handleRetry(alert.id, del.id)
                                  }
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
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
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="recipients">
          <Card>
            <CardContent className="p-5 space-y-5">
              {/* Add recipient form */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <Select
                  value={selectedPusher}
                  onValueChange={setSelectedPusher}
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
                  <SelectContent>
                    {availablePushers.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="font-mono text-xs">
                          {p.plugin_name} / {p.identifier}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  disabled={!selectedPusher || addRecipient.isPending}
                  onClick={() => void handleAddRecipient()}
                >
                  <Plus className="h-4 w-4" />
                  {t("alerts.addRecipient")}
                </Button>
              </div>

              {recipientsQuery.isLoading ? (
                <LoadingState />
              ) : (recipientsQuery.data ?? []).length === 0 ? (
                <EmptyState
                  icon={<Bell className="h-5 w-5" />}
                  title={t("alerts.recipientsEmptyTitle")}
                  description={t("alerts.recipientsEmptyDesc")}
                />
              ) : (
                <div className="divide-y rounded-md border">
                  {(recipientsQuery.data ?? []).map((rec) => (
                    <div
                      key={rec.instance_id}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium">
                          {rec.identifier}
                        </div>
                        <div className="text-xs font-mono text-muted-foreground truncate">
                          {rec.plugin_name}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("common.remove")}
                        onClick={() => setRemovingRecipient(rec)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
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
