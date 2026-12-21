import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  Ban,
  Eye,
  RotateCcw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import {
  useDismissFlowItemMutation,
  useFlowItemsQuery,
  useFlowRunsQuery,
  useFlowsQuery,
  useResendUncertainItemMutation,
  useRetryFlowItemMutation,
} from "@/api/hooks";
import type { FlowItem, FlowItemStatus, FlowRun, FlowRunStatus } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ManualSendDialog } from "@/components/common/ManualSendDialog";
import {
  ItemStatusBadge,
  NodeStatusBadge,
  PushDeliveryStatusBadge,
  RoleBadge,
  RunStatusBadge,
} from "@/components/common/StatusBadges";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn, formatDateTime, formatDurationMs } from "@/lib/utils";

export function ExecutionsPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = searchParams.get("tab") === "items" ? "items" : "runs";
  const [activeTab, setActiveTab] = useState(initialTab);
  const [flowFilter, setFlowFilter] = useState(
    searchParams.get("flow") ?? "all",
  );
  const [runStatusFilter, setRunStatusFilter] = useState<"all" | FlowRunStatus>(
    "all",
  );
  const [itemStatusFilter, setItemStatusFilter] = useState<
    "all" | FlowItemStatus
  >((searchParams.get("status") as FlowItemStatus) || "all");

  const [selectedRun, setSelectedRun] = useState<FlowRun | null>(null);
  const [snapshotItem, setSnapshotItem] = useState<FlowItem | null>(null);
  const [manualSendIds, setManualSendIds] = useState<string[] | null>(null);
  const [confirmUncertain, setConfirmUncertain] = useState<{
    item: FlowItem;
    action: "resend" | "ignore";
  } | null>(null);

  const flowsQuery = useFlowsQuery();
  const runsQuery = useFlowRunsQuery({
    flow_id: flowFilter === "all" ? undefined : flowFilter,
    status: runStatusFilter === "all" ? undefined : runStatusFilter,
  });
  const itemsQuery = useFlowItemsQuery({
    flow_id: flowFilter === "all" ? undefined : flowFilter,
    status: itemStatusFilter === "all" ? undefined : itemStatusFilter,
  });

  const retryItem = useRetryFlowItemMutation();
  const dismissItem = useDismissFlowItemMutation();
  const resendUncertain = useResendUncertainItemMutation();

  const uncertainCount = useMemo(
    () =>
      (itemsQuery.data ?? []).filter((item) => item.status === "uncertain")
        .length,
    [itemsQuery.data],
  );

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const handleUncertainConfirm = async () => {
    if (!confirmUncertain) return;
    try {
      if (confirmUncertain.action === "resend") {
        await resendUncertain.mutateAsync(confirmUncertain.item.id);
        toast.success(t("executions.itemResent"));
      } else {
        await dismissItem.mutateAsync(confirmUncertain.item.id);
        toast.success(t("executions.itemDismissed"));
      }
      setConfirmUncertain(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleRetryItem = async (itemId: string) => {
    try {
      await retryItem.mutateAsync(itemId);
      toast.success(t("executions.retryTriggered"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleDismissItem = async (itemId: string) => {
    try {
      await dismissItem.mutateAsync(itemId);
      toast.success(t("executions.itemDismissed"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("executions.title")}
        description={t("executions.subtitle")}
      />

      {uncertainCount > 0 && (
        <Alert variant="warning" className="items-center justify-between flex-wrap">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <span className="text-sm font-medium">
              {t("executions.uncertainBanner", { count: uncertainCount })}
            </span>
          </div>
          {activeTab !== "items" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setItemStatusFilter("uncertain");
                handleTabChange("items");
              }}
            >
              {t("overview.goHandle")}
            </Button>
          )}
        </Alert>
      )}

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList>
            <TabsTrigger value="runs">{t("executions.tabRuns")}</TabsTrigger>
            <TabsTrigger value="items">{t("executions.tabItems")}</TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap gap-2">
            <Select value={flowFilter} onValueChange={setFlowFilter}>
              <SelectTrigger className="w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("executions.allFlows")}</SelectItem>
                {(flowsQuery.data ?? []).map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {activeTab === "runs" ? (
              <Select
                value={runStatusFilter}
                onValueChange={(v) =>
                  setRunStatusFilter(v as "all" | FlowRunStatus)
                }
              >
                <SelectTrigger className="w-[150px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("executions.allStatuses")}
                  </SelectItem>
                  {(
                    [
                      "waiting",
                      "running",
                      "completed",
                      "failed",
                      "uncertain",
                      "cancelled",
                    ] as FlowRunStatus[]
                  ).map((st) => (
                    <SelectItem key={st} value={st}>
                      {t(`executions.runStatus.${st}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select
                value={itemStatusFilter}
                onValueChange={(v) =>
                  setItemStatusFilter(v as "all" | FlowItemStatus)
                }
              >
                <SelectTrigger className="w-[150px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("executions.allStatuses")}
                  </SelectItem>
                  {(
                    [
                      "pending",
                      "done",
                      "dropped",
                      "failed",
                      "uncertain",
                      "dismissed",
                      "retried",
                    ] as FlowItemStatus[]
                  ).map((st) => (
                    <SelectItem key={st} value={st}>
                      {t(`executions.itemStatus.${st}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {/* Runs tab */}
        <TabsContent value="runs">
          <Card>
            {runsQuery.isLoading ? (
              <LoadingState />
            ) : runsQuery.isError ? (
              <ErrorState error={runsQuery.error} onRetry={() => void runsQuery.refetch()} />
            ) : (runsQuery.data ?? []).length === 0 ? (
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title={t("executions.emptyRuns")}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("executions.colRun")}</TableHead>
                    <TableHead>{t("executions.colFlow")}</TableHead>
                    <TableHead>{t("executions.colKind")}</TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead>{t("executions.colCounts")}</TableHead>
                    <TableHead>{t("executions.colDuration")}</TableHead>
                    <TableHead>{t("executions.colStarted")}</TableHead>
                    <TableHead className="text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(runsQuery.data ?? []).map((run) => (
                    <TableRow key={run.id}>
                      <TableCell className="font-mono text-xs">
                        {run.id}
                      </TableCell>
                      <TableCell className="font-medium text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{run.flow_name}</span>
                          {run.is_baseline && (
                            <Badge variant="outline" className="text-[10px]">
                              {t("executions.nodeStatus.baseline")}
                            </Badge>
                          )}
                          {run.push_dry_run && (
                            <Badge variant="info" className="text-[10px]">
                              {t("executions.dryRunBadge")}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="muted" className="text-[11px]">
                          {t(`executions.runKind.${run.kind}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <RunStatusBadge status={run.status} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {(
                            Object.entries(run.item_counts) as [
                              FlowItemStatus,
                              number,
                            ][]
                          )
                            .filter(([, count]) => count > 0)
                            .map(([st, count]) => (
                              <Badge
                                key={st}
                                variant="outline"
                                className="text-[10px] px-1.5 py-0"
                              >
                                {t(`executions.itemStatus.${st}`)} {count}
                              </Badge>
                            ))}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {formatDurationMs(run.duration_ms)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDateTime(
                          run.started_at,
                          i18n.language === "en" ? "en-US" : "zh-CN",
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setSelectedRun(run)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {t("common.view")}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        {/* FlowItems tab */}
        <TabsContent value="items">
          <Card>
            {itemsQuery.isLoading ? (
              <LoadingState />
            ) : itemsQuery.isError ? (
              <ErrorState error={itemsQuery.error} onRetry={() => void itemsQuery.refetch()} />
            ) : (itemsQuery.data ?? []).length === 0 ? (
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title={t("executions.emptyItems")}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("executions.colItem")}</TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead>{t("executions.colDeliveries")}</TableHead>
                    <TableHead>{t("executions.colNode")}</TableHead>
                    <TableHead>{t("common.time")}</TableHead>
                    <TableHead className="text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(itemsQuery.data ?? []).map((item) => (
                    <TableRow
                      key={item.id}
                      className={cn(
                        item.status === "uncertain" && "bg-warning/8",
                        item.status === "failed" && "bg-destructive/5",
                      )}
                    >
                      <TableCell>
                        <div className="space-y-1 max-w-md min-w-[200px]">
                          <div className="font-medium text-sm truncate">
                            {item.preview_title}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {item.preview_excerpt}
                          </div>
                          {item.last_error && (
                            <div className="text-[11px] font-mono text-destructive">
                              {item.last_error}
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <ItemStatusBadge status={item.status} />
                          {item.push_dry_run && (
                            <Badge variant="info" className="text-[10px]">
                              {t("executions.dryRunBadge")}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {item.deliveries.length === 0 ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {item.deliveries.map((d) => (
                              <div
                                key={d.id}
                                className="inline-flex items-center gap-1"
                              >
                                <span className="text-[11px] font-mono text-muted-foreground">
                                  {d.instance_label.split(" / ").pop() ?? d.instance_label}:
                                </span>
                                <PushDeliveryStatusBadge status={d.status} />
                              </div>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {item.current_node_label ?? "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDateTime(
                          item.updated_at,
                          i18n.language === "en" ? "en-US" : "zh-CN",
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => setSnapshotItem(item)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {t("executions.viewSnapshots")}
                          </Button>
                          {item.status === "uncertain" && (
                            <>
                              <Button
                                size="sm"
                                variant="warning"
                                className="h-7 px-2 text-xs"
                                onClick={() =>
                                  setConfirmUncertain({ item, action: "resend" })
                                }
                              >
                                <Send className="h-3.5 w-3.5" />
                                {t("executions.uncertainResend")}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() =>
                                  setConfirmUncertain({ item, action: "ignore" })
                                }
                              >
                                <Ban className="h-3.5 w-3.5" />
                                {t("executions.uncertainIgnore")}
                              </Button>
                            </>
                          )}
                          {item.status === "failed" && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => void handleRetryItem(item.id)}
                                disabled={retryItem.isPending}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                {t("executions.retryItem")}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => void handleDismissItem(item.id)}
                              >
                                {t("executions.dismiss")}
                              </Button>
                            </>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title={t("executions.manualSend")}
                            aria-label={t("executions.manualSend")}
                            onClick={() => setManualSendIds([item.id])}
                          >
                            <Send className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Run Detail Dialog */}
      <RunDetailDialog
        run={selectedRun}
        onClose={() => setSelectedRun(null)}
        onInspectItem={(item) => {
          setSelectedRun(null);
          setSnapshotItem(item);
        }}
      />

      {/* Snapshot Inspector Dialog */}
      <SnapshotDialog
        item={snapshotItem}
        onClose={() => setSnapshotItem(null)}
      />

      {/* Manual Send Dialog */}
      <ManualSendDialog
        open={Boolean(manualSendIds)}
        onOpenChange={(open) => !open && setManualSendIds(null)}
        itemIds={manualSendIds ?? []}
      />

      {/* Uncertain confirm */}
      <ConfirmDialog
        open={Boolean(confirmUncertain)}
        onOpenChange={(open) => !open && setConfirmUncertain(null)}
        variant={confirmUncertain?.action === "resend" ? "warning" : "default"}
        title={
          confirmUncertain?.action === "resend"
            ? t("executions.uncertainResendConfirmTitle")
            : t("executions.uncertainIgnoreConfirmTitle")
        }
        description={
          confirmUncertain?.action === "resend"
            ? t("executions.uncertainResendConfirmDesc")
            : t("executions.uncertainIgnoreConfirmDesc")
        }
        confirmLabel={
          confirmUncertain?.action === "resend"
            ? t("executions.uncertainResend")
            : t("executions.uncertainIgnore")
        }
        loading={resendUncertain.isPending || dismissItem.isPending}
        onConfirm={handleUncertainConfirm}
      />
    </div>
  );
}

function RunDetailDialog({
  run,
  onClose,
  onInspectItem,
}: {
  run: FlowRun | null;
  onClose: () => void;
  onInspectItem: (item: FlowItem) => void;
}) {
  const { t, i18n } = useTranslation();
  const itemsQuery = useFlowItemsQuery(run ? { run_id: run.id } : undefined);

  return (
    <Dialog open={Boolean(run)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("executions.runDetailTitle")}</span>
            {run && <code className="text-xs font-mono text-muted-foreground">{run.id}</code>}
            {run && <RunStatusBadge status={run.status} />}
          </DialogTitle>
          {run && (
            <DialogDescription>
              {run.flow_name} ·{" "}
              {formatDateTime(
                run.started_at,
                i18n.language === "en" ? "en-US" : "zh-CN",
              )}{" "}
              · {t("executions.durationLabel", { duration: formatDurationMs(run.duration_ms) })}
            </DialogDescription>
          )}
        </DialogHeader>

        {run && (
          <div className="space-y-5 py-1">
            {run.is_baseline && (
              <Alert variant="info">{t("executions.baselineNote")}</Alert>
            )}

            <div className="space-y-2">
              <h4 className="text-sm font-medium">
                {t("executions.nodeTimeline")}
              </h4>
              <div className="space-y-2">
                {(run.node_executions ?? []).map((ne) => (
                  <div
                    key={ne.id}
                    className="rounded-md border p-3 space-y-1.5 bg-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono text-muted-foreground">
                          #{ne.node_index + 1}
                        </span>
                        <RoleBadge role={ne.role} />
                        <span className="text-xs font-mono font-medium">
                          {ne.instance_label}
                        </span>
                      </div>
                      <NodeStatusBadge status={ne.status} />
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground font-mono">
                      <span>{formatDurationMs(ne.duration_ms)}</span>
                      <span>{t("executions.itemsIn", { count: ne.items_in })}</span>
                      <span>
                        {t("executions.itemsOut", { count: ne.items_out })}
                      </span>
                    </div>
                    {ne.message && (
                      <p className="text-xs text-muted-foreground">
                        {ne.message}
                      </p>
                    )}
                    {ne.error_message && (
                      <p className="text-xs font-mono text-destructive rounded bg-destructive/8 px-2 py-1">
                        {ne.error_message}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {(itemsQuery.data ?? []).length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-medium">
                  {t("executions.relatedItems")}
                </h4>
                <div className="space-y-1.5">
                  {(itemsQuery.data ?? []).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">
                          {item.preview_title}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {item.current_node_label}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <ItemStatusBadge status={item.status} />
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => onInspectItem(item)}
                        >
                          {t("executions.viewSnapshots")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SnapshotDialog({
  item,
  onClose,
}: {
  item: FlowItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rawMode, setRawMode] = useState(false);

  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("executions.snapshotTitle")}</span>
            {item && <ItemStatusBadge status={item.status} />}
          </DialogTitle>
          <DialogDescription>
            {item?.preview_title} — {t("executions.snapshotDesc")}
          </DialogDescription>
        </DialogHeader>

        {item && (
          <div className="space-y-5">
            {/* Per-pusher deliveries */}
            <div className="space-y-2">
              <h4 className="text-sm font-medium">
                {t("executions.deliveriesTitle")}
              </h4>
              {item.deliveries.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("executions.noDeliveries")}
                </p>
              ) : (
                <div className="space-y-2">
                  {item.deliveries.map((del) => (
                    <div
                      key={del.id}
                      className={cn(
                        "rounded-lg border p-3 space-y-2 bg-card",
                        del.status === "dry_run" && "border-info/40 bg-info/5",
                        del.status === "uncertain" && "border-warning/40 bg-warning/8",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            #{del.node_index + 1}
                          </Badge>
                          <span className="text-xs font-mono font-medium truncate">
                            {del.instance_label}
                          </span>
                          <PushDeliveryStatusBadge status={del.status} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-muted-foreground">
                          <span>
                            {t("executions.attemptsLabel", {
                              count: del.attempts,
                            })}
                          </span>
                          {del.call_id && (
                            <span>
                              {t("executions.callIdLabel")}: {del.call_id}
                            </span>
                          )}
                        </div>
                      </div>
                      {del.last_error && (
                        <p className="text-xs font-mono text-destructive rounded bg-destructive/8 px-2 py-1">
                          {del.last_error}
                        </p>
                      )}
                      {del.payload && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-muted-foreground">
                            {del.status === "dry_run"
                              ? t("executions.dryRunPayloadTitle")
                              : t("executions.deliveryPayloadTitle")}
                          </div>
                          <pre className="rounded-md border bg-background p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                            {JSON.stringify(del.payload, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
                <button
                  type="button"
                  onClick={() => setRawMode(false)}
                  className={cn(
                    "px-2.5 py-1 text-xs rounded-sm font-medium cursor-pointer",
                    !rawMode
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground",
                  )}
                >
                  {t("executions.renderedPreview")}
                </button>
                <button
                  type="button"
                  onClick={() => setRawMode(true)}
                  className={cn(
                    "px-2.5 py-1 text-xs rounded-sm font-medium cursor-pointer",
                    rawMode
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground",
                  )}
                >
                  {t("executions.rawMarkdown")}
                </button>
              </div>
            </div>

            {(item.snapshots ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                {t("executions.noSnapshots")}
              </p>
            ) : (
              <div className="space-y-3">
                {(item.snapshots ?? []).map((snap, idx) => (
                  <div
                    key={`${snap.instance_id}-${idx}`}
                    className="rounded-lg border p-3.5 space-y-2.5 bg-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          #{snap.node_index + 1}
                        </Badge>
                        <RoleBadge role={snap.role} />
                        <span className="text-xs font-mono font-medium">
                          {snap.instance_label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground font-mono">
                        <span>{formatDurationMs(snap.duration_ms)}</span>
                        <Badge
                          variant={
                            snap.status === "ok"
                              ? "success"
                              : snap.status === "dry_run"
                                ? "info"
                                : snap.status === "dropped"
                                  ? "muted"
                                  : snap.status === "uncertain"
                                    ? "warning"
                                    : "destructive"
                          }
                        >
                          {snap.status}
                        </Badge>
                      </div>
                    </div>

                    {snap.reason && (
                      <p className="text-xs text-muted-foreground rounded bg-muted px-2.5 py-1.5">
                        {t("executions.droppedReason", { reason: snap.reason })}
                      </p>
                    )}

                    {snap.error && (
                      <p className="text-xs font-mono text-destructive rounded bg-destructive/8 px-2.5 py-1.5">
                        {snap.error}
                      </p>
                    )}

                    {snap.body && (
                      <div className="rounded-md border bg-muted/20 p-3">
                        {rawMode ? (
                          <pre className="text-xs font-mono whitespace-pre-wrap break-words">
                            {snap.body}
                          </pre>
                        ) : (
                          <MarkdownView content={snap.body} />
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
