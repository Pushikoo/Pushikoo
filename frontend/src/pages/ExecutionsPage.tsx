import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Copy,
  Eye,
  MoreHorizontal,
  RotateCcw,
  Send,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useDismissFlowItemMutation,
  useFlowItemsQuery,
  useFlowRunsQuery,
  useFlowsQuery,
  useResendUncertainItemMutation,
  useRetryFlowItemMutation,
  useSummaryQuery,
} from "@/api/hooks";
import type {
  FlowItem,
  FlowItemStatus,
  FlowRun,
  FlowRunStatus,
} from "@/api/types";
import { AutoRetryHint } from "@/components/common/AutoRetryHint";
import { PaginationBar } from "@/components/common/PaginationBar";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ManualSendDialog } from "@/components/common/ManualSendDialog";
import {
  DEFAULT_PAGE_SIZE,
  useClampPage,
  usePaginationParams,
} from "@/hooks/usePaginationParams";
import {
  ItemStatusBadge,
  NodeSnapshotStatusBadge,
  NodeStatusBadge,
  PushDeliveryStatusBadge,
  RoleBadge,
  RunStatusBadge,
} from "@/components/common/StatusBadges";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { buildPreviewText } from "@/lib/markdownText";
import { parseInstanceLabel } from "@/lib/pluginName";
import { toastError } from "@/lib/toastError";
import { cn, formatDateTime, formatDurationMs, getIntlLocale } from "@/lib/utils";

const RUN_STATUSES: FlowRunStatus[] = [
  "waiting",
  "running",
  "completed",
  "failed",
  "uncertain",
  "cancelled",
];

const ITEM_STATUSES: FlowItemStatus[] = [
  "pending",
  "done",
  "dropped",
  "failed",
  "uncertain",
  "dismissed",
  "retried",
];

export function ExecutionsPage() {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get("tab") === "items" ? "items" : "runs";
  const flowFilter = searchParams.get("flow") ?? "all";
  const runStatusFilter =
    (searchParams.get("runStatus") as FlowRunStatus | null) ?? "all";
  const itemStatusFilter =
    (searchParams.get("status") as FlowItemStatus | null) ?? "all";
  const runIdParam = searchParams.get("run");

  const [selectedRun, setSelectedRun] = useState<FlowRun | null>(null);
  const [snapshotItem, setSnapshotItem] = useState<FlowItem | null>(null);
  const [returnToRun, setReturnToRun] = useState<FlowRun | null>(null);
  const [manualSendIds, setManualSendIds] = useState<string[] | null>(null);
  const [retryingIds, setRetryingIds] = useState<Set<string>>(() => new Set());
  const [confirmAction, setConfirmAction] = useState<{
    item: FlowItem;
    action: "resend" | "ignore";
  } | null>(null);

  const runsPagination = usePaginationParams("runs");
  const itemsPagination = usePaginationParams("items");

  const flowsQuery = useFlowsQuery();
  const summaryQuery = useSummaryQuery();
  const runsQuery = useFlowRunsQuery({
    flow_id: flowFilter === "all" ? undefined : flowFilter,
    status: runStatusFilter === "all" ? undefined : runStatusFilter,
    limit: runsPagination.limit,
    offset: runsPagination.offset,
  });
  const itemsQuery = useFlowItemsQuery({
    flow_id: flowFilter === "all" ? undefined : flowFilter,
    status: itemStatusFilter === "all" ? undefined : itemStatusFilter,
    limit: itemsPagination.limit,
    offset: itemsPagination.offset,
  });

  const runs = useMemo(() => runsQuery.data?.items ?? [], [runsQuery.data]);
  const runsTotal = runsQuery.data?.total ?? 0;
  const items = itemsQuery.data?.items ?? [];
  const itemsTotal = itemsQuery.data?.total ?? 0;

  // Deep link support: /executions?run=<id>
  useEffect(() => {
    if (!runIdParam || runs.length === 0) return;
    if (selectedRun?.id === runIdParam) return;
    const found = runs.find((r) => r.id === runIdParam);
    if (found) setSelectedRun(found);
  }, [runIdParam, runs, selectedRun?.id]);

  useClampPage(
    runsPagination.page,
    runsPagination.pageSize,
    runsQuery.data?.total,
    !runsQuery.isLoading && !runsQuery.isPlaceholderData,
    runsPagination.setPage,
  );
  useClampPage(
    itemsPagination.page,
    itemsPagination.pageSize,
    itemsQuery.data?.total,
    !itemsQuery.isLoading && !itemsQuery.isPlaceholderData,
    itemsPagination.setPage,
  );

  const retryItem = useRetryFlowItemMutation();
  const dismissItem = useDismissFlowItemMutation();
  const resendUncertain = useResendUncertainItemMutation();

  const uncertainCount = summaryQuery.data?.items_uncertain ?? 0;

  const flowItems = useMemo(
    () => [
      { value: "all", label: t("executions.allFlows") },
      ...(flowsQuery.data ?? []).map((f) => ({ value: f.id, label: f.name })),
    ],
    [flowsQuery.data, t],
  );

  const runStatusItems = [
    { value: "all", label: t("executions.allStatuses") },
    ...RUN_STATUSES.map((st) => ({
      value: st,
      label: t(`executions.runStatus.${st}`),
    })),
  ];

  const itemStatusItems = [
    { value: "all", label: t("executions.allStatuses") },
    ...ITEM_STATUSES.map((st) => ({
      value: st,
      label: t(`executions.itemStatus.${st}`),
    })),
  ];

  const openRunDetail = (run: FlowRun) => {
    setSelectedRun(run);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("run", run.id);
        return next;
      },
      { replace: true },
    );
  };

  const closeRunDetail = () => {
    setSelectedRun(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("run");
        return next;
      },
      { replace: true },
    );
  };

  const handleTabChange = (tab: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === "runs") next.delete("tab");
        else next.set("tab", tab);
        return next;
      },
      { replace: true },
    );
  };

  const handleFlowFilterChange = (value: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === "all") next.delete("flow");
        else next.set("flow", value);
        next.delete("runs_page");
        next.delete("items_page");
        return next;
      },
      { replace: true },
    );
  };

  const handleRunStatusChange = (value: "all" | FlowRunStatus) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === "all") next.delete("runStatus");
        else next.set("runStatus", value);
        next.delete("runs_page");
        return next;
      },
      { replace: true },
    );
  };

  const handleItemStatusChange = (value: "all" | FlowItemStatus) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === "all") next.delete("status");
        else next.set("status", value);
        next.delete("items_page");
        return next;
      },
      { replace: true },
    );
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    try {
      if (confirmAction.action === "resend") {
        await resendUncertain.mutateAsync(confirmAction.item.id);
        toast.add({ title: t("executions.itemResent"), type: "success" });
      } else {
        await dismissItem.mutateAsync(confirmAction.item.id);
        toast.add({ title: t("executions.itemDismissed"), type: "success" });
      }
      setConfirmAction(null);
    } catch (err) {
      toastError(err, "common.actionFailed", t);
    }
  };

  const handleRetryItem = async (itemId: string) => {
    setRetryingIds((prev) => new Set(prev).add(itemId));
    try {
      await retryItem.mutateAsync(itemId);
      toast.add({ title: t("executions.retryTriggered"), type: "success" });
    } catch (err) {
      toastError(err, "common.actionFailed", t);
    } finally {
      setRetryingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  const imagePlaceholder = t("messages.imagePlaceholder");
  const untitled = t("messages.untitled");

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("executions.title")}
        description={t("executions.retentionNote")}
      />

      {uncertainCount > 0 && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>
            {t("executions.uncertainBanner", { count: uncertainCount })}
          </AlertTitle>
          {activeTab !== "items" && (
            <AlertAction>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSearchParams(
                    (prev) => {
                      const next = new URLSearchParams(prev);
                      next.set("tab", "items");
                      next.set("status", "uncertain");
                      next.delete("items_page");
                      return next;
                    },
                    { replace: true },
                  );
                }}
              >
                {t("overview.goHandle")}
              </Button>
            </AlertAction>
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
            <Select
              items={flowItems}
              value={flowFilter}
              onValueChange={(v) => v && handleFlowFilterChange(v)}
            >
              <SelectTrigger className="h-9 w-48 rounded-md bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {flowItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {activeTab === "runs" ? (
              <Select
                items={runStatusItems}
                value={runStatusFilter}
                onValueChange={(v) =>
                  v && handleRunStatusChange(v as "all" | FlowRunStatus)
                }
              >
                <SelectTrigger className="h-9 w-36 rounded-md bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {runStatusItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : (
              <Select
                items={itemStatusItems}
                value={itemStatusFilter}
                onValueChange={(v) =>
                  v && handleItemStatusChange(v as "all" | FlowItemStatus)
                }
              >
                <SelectTrigger className="h-9 w-36 rounded-md bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {itemStatusItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {/* Runs tab */}
        <TabsContent value="runs">
          <Card className="gap-0 py-0">
            {runsQuery.isLoading ? (
              <TableSkeleton rows={6} cols={5} />
            ) : runsQuery.isError ? (
              <ErrorState
                error={runsQuery.error}
                onRetry={() => void runsQuery.refetch()}
              />
            ) : runs.length === 0 ? (
              <EmptyState
                icon={<Activity />}
                title={t("executions.emptyRuns")}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">
                      {t("executions.colFlow")}
                    </TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead className="text-right">
                      {t("executions.colDuration")}
                    </TableHead>
                    <TableHead>{t("executions.colStarted")}</TableHead>
                    <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run) => {
                    const countEntries = (
                      Object.entries(run.item_counts) as [
                        FlowItemStatus,
                        number,
                      ][]
                    ).filter(([, count]) => count > 0);
                    return (
                      <TableRow key={run.id}>
                        <TableCell className="pl-4 text-sm font-medium">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openRunDetail(run)}
                              className="cursor-pointer text-left hover:text-primary hover:underline"
                            >
                              {run.flow_name}
                            </button>
                            {run.kind !== "scheduled" && (
                              <span className="text-xs font-normal text-muted-foreground">
                                {t(`executions.runKind.${run.kind}`)}
                              </span>
                            )}
                            {run.is_baseline && (
                              <span className="text-xs font-normal text-muted-foreground">
                                {t("executions.nodeStatus.baseline")}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2 tabular-nums">
                            <RunStatusBadge status={run.status} />
                            {countEntries.length > 0 && (
                              <span className="text-xs text-muted-foreground">
                                {countEntries
                                  .map(([st, count]) =>
                                    t("executions.itemCountSummary", {
                                      count,
                                      status: t(`executions.itemStatus.${st}`),
                                    }),
                                  )
                                  .join(" · ")}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                          {formatDurationMs(run.duration_ms, locale)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(run.started_at, locale)}
                        </TableCell>
                        <TableCell className="sticky right-0 bg-card pr-4 text-right">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("common.view")}
                                  onClick={() => openRunDetail(run)}
                                />
                              }
                            >
                              <Eye />
                            </TooltipTrigger>
                            <TooltipContent>
                              {t("executions.runDetailTitle")}
                            </TooltipContent>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            {!runsQuery.isLoading && !runsQuery.isError && (
              <PaginationBar
                page={runsPagination.page}
                pageSize={runsPagination.pageSize}
                total={runsTotal}
                disabled={runsQuery.isFetching}
                onPageChange={runsPagination.setPage}
                onPageSizeChange={runsPagination.setPageSize}
              />
            )}
          </Card>
        </TabsContent>

        {/* FlowItems tab */}
        <TabsContent value="items">
          <Card className="gap-0 py-0">
            {itemsQuery.isLoading ? (
              <TableSkeleton rows={6} cols={5} />
            ) : itemsQuery.isError ? (
              <ErrorState
                error={itemsQuery.error}
                onRetry={() => void itemsQuery.refetch()}
              />
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Activity />}
                title={t("executions.emptyItems")}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">
                      {t("executions.colItem")}
                    </TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead>{t("executions.colDeliveries")}</TableHead>
                    <TableHead>{t("common.time")}</TableHead>
                    <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const preview = buildPreviewText(
                      item.preview_title,
                      item.preview_excerpt,
                      {
                        imagePlaceholder,
                        emptyFallback: untitled,
                      },
                    );
                    const currentParsed = item.current_node_label
                      ? parseInstanceLabel(item.current_node_label)
                      : null;
                    const isRetryingThis = retryingIds.has(item.id);

                    return (
                      <TableRow
                        key={item.id}
                        className={cn(
                          item.status === "uncertain" &&
                            "border-l-2 border-l-warning",
                          item.status === "failed" &&
                            "border-l-2 border-l-destructive",
                        )}
                      >
                        <TableCell className="pl-4 whitespace-normal">
                          <div className="flex max-w-72 min-w-44 flex-col gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setReturnToRun(null);
                                setSnapshotItem(item);
                              }}
                              className="truncate text-left text-sm font-medium hover:text-primary hover:underline"
                            >
                              {preview.title}
                            </button>
                            {preview.excerpt && (
                              <span className="truncate text-xs text-muted-foreground">
                                {preview.excerpt}
                              </span>
                            )}
                            {item.last_error && (
                              <span className="line-clamp-2 text-2xs text-destructive">
                                {item.last_error}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <div className="flex max-w-36 flex-col items-start gap-1">
                            <ItemStatusBadge status={item.status} />
                            <AutoRetryHint item={item} />
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {item.deliveries.length === 0 ? (
                            currentParsed ? (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <span className="text-xs text-muted-foreground" />
                                  }
                                >
                                  {currentParsed.display}
                                </TooltipTrigger>
                                <TooltipContent>
                                  {currentParsed.fullLabel}
                                </TooltipContent>
                              </Tooltip>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )
                          ) : (
                            <div className="flex flex-col gap-1">
                              {item.deliveries.map((d) => {
                                const parsed = parseInstanceLabel(
                                  d.instance_label,
                                );
                                return (
                                  <span
                                    key={d.id}
                                    className="inline-flex items-center gap-1.5"
                                  >
                                    <Tooltip>
                                      <TooltipTrigger
                                        render={
                                          <span className="max-w-40 truncate text-xs text-muted-foreground" />
                                        }
                                      >
                                        {parsed.display}
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        {parsed.fullLabel}
                                      </TooltipContent>
                                    </Tooltip>
                                    <PushDeliveryStatusBadge status={d.status} />
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(item.updated_at, locale)}
                        </TableCell>
                        <TableCell className="sticky right-0 bg-card pr-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            {item.status === "uncertain" && (
                              <Button
                                size="sm"
                                variant="warning"
                                onClick={() =>
                                  setConfirmAction({ item, action: "resend" })
                                }
                              >
                                <Send data-icon="inline-start" />
                                {t("executions.uncertainResend")}
                              </Button>
                            )}
                            {item.status === "failed" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isRetryingThis}
                                onClick={() => void handleRetryItem(item.id)}
                              >
                                {isRetryingThis ? (
                                  <Spinner data-icon="inline-start" />
                                ) : (
                                  <RotateCcw data-icon="inline-start" />
                                )}
                                {t("executions.retryItem")}
                              </Button>
                            )}
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t("executions.viewSnapshots")}
                                    onClick={() => {
                                      setReturnToRun(null);
                                      setSnapshotItem(item);
                                    }}
                                  />
                                }
                              >
                                <Eye />
                              </TooltipTrigger>
                              <TooltipContent>
                                {t("executions.viewSnapshots")}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t("common.actions")}
                                  />
                                }
                              >
                                <MoreHorizontal />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuGroup>
                                  <DropdownMenuItem
                                    onClick={() => setManualSendIds([item.id])}
                                  >
                                    <Send />
                                    {t("executions.manualSend")}
                                  </DropdownMenuItem>
                                  {(item.status === "uncertain" ||
                                    item.status === "failed") && (
                                    <DropdownMenuItem
                                      onClick={() =>
                                        setConfirmAction({
                                          item,
                                          action: "ignore",
                                        })
                                      }
                                    >
                                      <Ban />
                                      {t("executions.dismiss")}
                                    </DropdownMenuItem>
                                  )}
                                </DropdownMenuGroup>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            {!itemsQuery.isLoading && !itemsQuery.isError && (
              <PaginationBar
                page={itemsPagination.page}
                pageSize={itemsPagination.pageSize}
                total={itemsTotal}
                disabled={itemsQuery.isFetching}
                onPageChange={itemsPagination.setPage}
                onPageSizeChange={itemsPagination.setPageSize}
              />
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Run Detail Dialog */}
      <RunDetailDialog
        run={selectedRun}
        onClose={closeRunDetail}
        onInspectItem={(item) => {
          setReturnToRun(selectedRun);
          setSelectedRun(null);
          setSnapshotItem(item);
        }}
      />

      {/* Snapshot Inspector Dialog */}
      <SnapshotDialog
        item={snapshotItem}
        onBack={
          returnToRun
            ? () => {
                setSnapshotItem(null);
                setSelectedRun(returnToRun);
                setReturnToRun(null);
              }
            : undefined
        }
        onClose={() => {
          setSnapshotItem(null);
          setReturnToRun(null);
        }}
      />

      {/* Manual Send Dialog */}
      <ManualSendDialog
        open={Boolean(manualSendIds)}
        onOpenChange={(open) => !open && setManualSendIds(null)}
        itemIds={manualSendIds ?? []}
      />

      {/* Unified confirm dialog for resend / ignore (EXE-5 / D-8) */}
      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        variant={confirmAction?.action === "resend" ? "warning" : "default"}
        title={
          confirmAction?.action === "resend"
            ? t("executions.uncertainResendConfirmTitle")
            : t("executions.ignoreConfirmTitle")
        }
        description={
          confirmAction?.action === "resend"
            ? t("executions.uncertainResendConfirmDesc")
            : t("executions.ignoreConfirmDesc")
        }
        confirmLabel={
          confirmAction?.action === "resend"
            ? t("executions.uncertainResend")
            : t("executions.dismiss")
        }
        loading={resendUncertain.isPending || dismissItem.isPending}
        onConfirm={handleConfirmAction}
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
  const locale = getIntlLocale(i18n.language);
  const [pager, setPager] = useState<{
    runId: string | null;
    page: number;
    pageSize: number;
  }>({ runId: null, page: 1, pageSize: DEFAULT_PAGE_SIZE });

  const activeRunId = run?.id ?? null;
  const page = pager.runId === activeRunId ? pager.page : 1;
  const pageSize =
    pager.runId === activeRunId ? pager.pageSize : DEFAULT_PAGE_SIZE;

  const itemsQuery = useFlowItemsQuery(
    {
      run_id: activeRunId ?? undefined,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
    { enabled: Boolean(activeRunId) },
  );
  const runItems = itemsQuery.data?.items ?? [];
  const runItemsTotal = itemsQuery.data?.total ?? 0;

  useClampPage(
    page,
    pageSize,
    itemsQuery.data?.total,
    Boolean(activeRunId) &&
      !itemsQuery.isLoading &&
      !itemsQuery.isPlaceholderData,
    (nextPage) => setPager({ runId: activeRunId, page: nextPage, pageSize }),
  );

  const copyRunId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.add({ title: t("common.copied"), type: "success" });
    } catch {
      toast.add({ title: id, type: "info" });
    }
  };

  const imagePlaceholder = t("messages.imagePlaceholder");
  const untitled = t("messages.untitled");

  return (
    <Dialog open={Boolean(run)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("executions.runDetailTitle")}</span>
            {run && <RunStatusBadge status={run.status} />}
          </DialogTitle>
          {run && (
            <DialogDescription className="flex flex-col gap-1 tabular-nums">
              <span>
                {run.flow_name}
                <span className="mx-1.5 opacity-40">·</span>
                {formatDateTime(run.started_at, locale)}
                <span className="mx-1.5 opacity-40">·</span>
                {t("executions.durationLabel", {
                  duration: formatDurationMs(run.duration_ms, locale),
                })}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-2xs break-all">
                <span>{run.id}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("common.copy")}
                  onClick={() => void copyRunId(run.id)}
                >
                  <Copy />
                </Button>
              </span>
            </DialogDescription>
          )}
        </DialogHeader>

        {run && (
          <ScrollArea className="-mx-4 -mb-4 max-h-[68vh] border-t border-border/60 bg-background/40">
            <div className="flex min-w-0 flex-col gap-5 px-5 py-4">
              {run.is_baseline && (
                <Alert variant="info">
                  <AlertDescription>
                    {t("executions.baselineNote")}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-col gap-2">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {t("executions.nodeTimeline")}
                </h4>
                <div className="relative flex flex-col gap-2.5 pl-5 before:absolute before:top-4 before:bottom-4 before:left-[7px] before:w-px before:bg-border">
                  {(run.node_executions ?? []).map((ne) => {
                    const parsed = parseInstanceLabel(ne.instance_label);
                    return (
                      <div
                        key={ne.id}
                        className="shadow-card relative flex flex-col gap-1.5 rounded-lg border border-card-border bg-card p-3"
                      >
                        <span
                          className={cn(
                            "absolute top-4 -left-[17px] size-2.5 rounded-full ring-4 ring-background",
                            ne.status === "success"
                              ? "bg-success"
                              : ne.status === "failed"
                                ? "bg-destructive"
                                : ne.status === "uncertain"
                                  ? "bg-warning"
                                  : ne.status === "running"
                                    ? "bg-info"
                                    : "bg-muted-foreground/40",
                          )}
                          aria-hidden="true"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted-foreground tabular-nums">
                              #{ne.node_index + 1}
                            </span>
                            <RoleBadge role={ne.role} />
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className="text-xs font-medium" />
                                }
                              >
                                {parsed.display}
                              </TooltipTrigger>
                              <TooltipContent>{parsed.fullLabel}</TooltipContent>
                            </Tooltip>
                          </div>
                          <NodeStatusBadge status={ne.status} />
                        </div>
                        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground tabular-nums">
                          <span>{formatDurationMs(ne.duration_ms, locale)}</span>
                          <span>
                            {t("executions.itemsIn", { count: ne.items_in })}
                          </span>
                          <span>
                            {t("executions.itemsOut", { count: ne.items_out })}
                          </span>
                          {ne.items_expired > 0 && (
                            <span>
                              {t("executions.itemsExpired", {
                                count: ne.items_expired,
                                days: ne.article_max_days,
                              })}
                            </span>
                          )}
                        </div>
                        {ne.message && (
                          <p className="text-xs text-muted-foreground">
                            {ne.message}
                          </p>
                        )}
                        {ne.error_message && (
                          <p className="rounded-md bg-destructive/8 px-2 py-1 text-xs text-destructive">
                            {ne.error_message}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {runItemsTotal > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-medium text-muted-foreground">
                      {t("executions.relatedItems")}
                    </h4>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {runItemsTotal}
                    </span>
                  </div>
                  <div className="flex flex-col overflow-hidden rounded-lg border border-card-border bg-card">
                    <div className="flex flex-col divide-y divide-border/60">
                      {runItems.map((item) => {
                        const preview = buildPreviewText(
                          item.preview_title,
                          item.preview_excerpt,
                          { imagePlaceholder, emptyFallback: untitled },
                        );
                        const nodeParsed = item.current_node_label
                          ? parseInstanceLabel(item.current_node_label)
                          : null;
                        const metaParts = [
                          nodeParsed?.display || null,
                          item.deliveries.length > 0
                            ? t("executions.deliveryCount", {
                                count: item.deliveries.length,
                              })
                            : null,
                        ].filter(Boolean);
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35"
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="truncate text-sm font-medium">
                                {preview.title}
                              </span>
                              {metaParts.length > 0 && (
                                <span className="truncate text-xs text-muted-foreground tabular-nums">
                                  {metaParts.join(" · ")}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <div className="flex flex-col items-end gap-0.5">
                                <ItemStatusBadge status={item.status} />
                                <AutoRetryHint item={item} />
                              </div>
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => onInspectItem(item)}
                              >
                                {t("executions.viewSnapshots")}
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <PaginationBar
                      page={page}
                      pageSize={pageSize}
                      total={runItemsTotal}
                      disabled={itemsQuery.isFetching}
                      onPageChange={(nextPage) =>
                        setPager({ runId: activeRunId, page: nextPage, pageSize })
                      }
                      onPageSizeChange={(nextSize) =>
                        setPager({ runId: activeRunId, page: 1, pageSize: nextSize })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SnapshotDialog({
  item,
  onBack,
  onClose,
}: {
  item: FlowItem | null;
  onBack?: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");

  const cleanedTitle = item?.preview_title?.trim();

  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="-ml-1.5 w-fit text-muted-foreground"
              onClick={onBack}
            >
              <ArrowLeft data-icon="inline-start" />
              {t("executions.backToRun")}
            </Button>
          )}
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("executions.snapshotTitle")}</span>
            {item && <ItemStatusBadge status={item.status} />}
            {item && <AutoRetryHint item={item} className="font-normal" />}
          </DialogTitle>
          <DialogDescription>
            {cleanedTitle
              ? `${cleanedTitle} — ${t("executions.snapshotDesc")}`
              : t("executions.snapshotDesc")}
          </DialogDescription>
        </DialogHeader>

        {item && (
          <ScrollArea className="-mx-4 -mb-4 max-h-[70vh] border-t border-border/60 bg-background/40">
            <div className="flex min-w-0 flex-col gap-5 px-5 py-4">
              {/* Per-Pusher deliveries */}
              <div className="flex flex-col gap-2">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {t("executions.deliveriesTitle")}
                </h4>
                {item.deliveries.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("executions.noDeliveries")}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {item.deliveries.map((del) => {
                      const parsed = parseInstanceLabel(del.instance_label);
                      return (
                        <div
                          key={del.id}
                          className={cn(
                            "flex flex-col gap-2 rounded-lg border bg-card p-3",
                            del.status === "uncertain" &&
                              "border-warning/35 bg-warning-subtle/50",
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className="text-xs text-muted-foreground tabular-nums">
                                #{del.node_index + 1}
                              </span>
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <span className="truncate text-xs font-medium" />
                                  }
                                >
                                  {parsed.display}
                                </TooltipTrigger>
                                <TooltipContent>{parsed.fullLabel}</TooltipContent>
                              </Tooltip>
                              <PushDeliveryStatusBadge status={del.status} />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                              <span>
                                {t("executions.attemptsLabel", {
                                  count: del.attempts,
                                })}
                              </span>
                              {del.call_id && (
                                <span className="font-mono text-2xs">
                                  {t("executions.callIdLabel")}: {del.call_id}
                                </span>
                              )}
                            </div>
                          </div>
                          {del.last_error && (
                            <p className="rounded-md bg-destructive/8 px-2 py-1 text-xs text-destructive">
                              {del.last_error}
                            </p>
                          )}
                          {del.payload && (
                            <div className="flex flex-col gap-1">
                              <span className="text-2xs font-medium text-muted-foreground">
                                {del.status === "dry_run"
                                  ? t("executions.dryRunPayloadTitle")
                                  : t("executions.deliveryPayloadTitle")}
                              </span>
                              <pre className="max-h-60 overflow-y-auto rounded-md border bg-background p-2.5 font-mono text-2xs break-words whitespace-pre-wrap">
                                {JSON.stringify(del.payload, null, 2)}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {(item.snapshots ?? []).length > 0 && (
                <div className="flex justify-end">
                  <ToggleGroup
                    variant="outline"
                    size="sm"
                    spacing={0}
                    value={[viewMode]}
                    onValueChange={(vals) => {
                      if (vals[0] === "rendered" || vals[0] === "raw") {
                        setViewMode(vals[0]);
                      }
                    }}
                  >
                    <ToggleGroupItem value="rendered">
                      {t("executions.renderedPreview")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="raw">
                      {t("executions.rawMarkdown")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
              )}

              {(item.snapshots ?? []).length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  {t("executions.noSnapshots")}
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {(item.snapshots ?? []).map((snap, idx) => {
                    const parsed = parseInstanceLabel(snap.instance_label);
                    return (
                      <div
                        key={`${snap.instance_id}-${idx}`}
                        className="flex flex-col gap-2.5 rounded-lg border bg-card p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted-foreground tabular-nums">
                              #{snap.node_index + 1}
                            </span>
                            <RoleBadge role={snap.role} />
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className="text-xs font-medium" />
                                }
                              >
                                {parsed.display}
                              </TooltipTrigger>
                              <TooltipContent>{parsed.fullLabel}</TooltipContent>
                            </Tooltip>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                            <span>{formatDurationMs(snap.duration_ms, locale)}</span>
                            <NodeSnapshotStatusBadge status={snap.status} />
                          </div>
                        </div>

                        {snap.reason && (
                          <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                            {t("executions.droppedReason", {
                              reason: snap.reason,
                            })}
                          </p>
                        )}

                        {snap.error && (
                          <p className="rounded-md bg-destructive/8 px-2.5 py-1.5 text-xs text-destructive">
                            {snap.error}
                          </p>
                        )}

                        {snap.body && (
                          <div className="rounded-md border bg-muted/20 p-3">
                            {viewMode === "raw" ? (
                              <pre className="font-mono text-xs break-words whitespace-pre-wrap">
                                {snap.body}
                              </pre>
                            ) : (
                              <MarkdownView content={snap.body} />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}
