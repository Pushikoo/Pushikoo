import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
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
  NodeStatusBadge,
  PushDeliveryStatusBadge,
  RoleBadge,
  RunStatusBadge,
} from "@/components/common/StatusBadges";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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

  const runs = runsQuery.data?.items ?? [];
  const runsTotal = runsQuery.data?.total ?? 0;
  const items = itemsQuery.data?.items ?? [];
  const itemsTotal = itemsQuery.data?.total ?? 0;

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

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", tab);
        return next;
      },
      { replace: true },
    );
  };

  const handleFlowFilterChange = (value: string) => {
    setFlowFilter(value);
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
    setRunStatusFilter(value);
    runsPagination.resetPage();
  };

  const handleItemStatusChange = (value: "all" | FlowItemStatus) => {
    setItemStatusFilter(value);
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

  const handleUncertainConfirm = async () => {
    if (!confirmUncertain) return;
    try {
      if (confirmUncertain.action === "resend") {
        await resendUncertain.mutateAsync(confirmUncertain.item.id);
        toast.add({ title: t("executions.itemResent"), type: "success" });
      } else {
        await dismissItem.mutateAsync(confirmUncertain.item.id);
        toast.add({ title: t("executions.itemDismissed"), type: "success" });
      }
      setConfirmUncertain(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleRetryItem = async (itemId: string) => {
    try {
      await retryItem.mutateAsync(itemId);
      toast.add({ title: t("executions.retryTriggered"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleDismissItem = async (itemId: string) => {
    try {
      await dismissItem.mutateAsync(itemId);
      toast.add({ title: t("executions.itemDismissed"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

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
                  setItemStatusFilter("uncertain");
                  handleTabChange("items");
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
              <SelectTrigger className="h-9 w-48 rounded-lg bg-card">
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
                <SelectTrigger className="h-9 w-36 rounded-lg bg-card">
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
                <SelectTrigger className="h-9 w-36 rounded-lg bg-card">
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
                    <TableHead className="pl-4">{t("executions.colFlow")}</TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead className="text-right">
                      {t("executions.colDuration")}
                    </TableHead>
                    <TableHead>{t("executions.colStarted")}</TableHead>
                    <TableHead className="pr-4 text-right">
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
                              onClick={() => setSelectedRun(run)}
                              className="cursor-pointer text-left hover:text-primary hover:underline"
                            >
                              {run.flow_name}
                            </button>
                            {run.kind !== "scheduled" && (
                              <Badge variant="muted">
                                {t(`executions.runKind.${run.kind}`)}
                              </Badge>
                            )}
                            {run.is_baseline && (
                              <Badge variant="outline">
                                {t("executions.nodeStatus.baseline")}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                            <RunStatusBadge status={run.status} />
                            {countEntries.map(([st, count]) => (
                              <Badge key={st} variant="outline">
                                {t(`executions.itemStatus.${st}`)} {count}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                          {formatDurationMs(run.duration_ms)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(
                            run.started_at,
                            getIntlLocale(i18n.language),
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("common.view")}
                                  onClick={() => setSelectedRun(run)}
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
                    <TableHead className="pl-4">{t("executions.colItem")}</TableHead>
                    <TableHead>{t("executions.colStatus")}</TableHead>
                    <TableHead>{t("executions.colDeliveries")}</TableHead>
                    <TableHead>{t("common.time")}</TableHead>
                    <TableHead className="pr-4 text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow
                      key={item.id}
                      className={cn(
                        item.status === "uncertain" &&
                          "shadow-[inset_3px_0_0_var(--warning)] bg-warning-subtle/30 hover:bg-warning-subtle/45",
                        item.status === "failed" &&
                          "shadow-[inset_3px_0_0_var(--destructive)] bg-destructive/4 hover:bg-destructive/8",
                      )}
                    >
                      <TableCell className="pl-4 whitespace-normal">
                        <div className="flex max-w-64 min-w-44 flex-col gap-0.5">
                          <span className="truncate text-sm font-medium">
                            {item.preview_title}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {item.preview_excerpt}
                          </span>
                          {item.last_error && (
                            <span className="line-clamp-2 font-mono text-[11px] text-destructive">
                              {item.last_error}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex max-w-32 flex-col items-start gap-1">
                          <ItemStatusBadge status={item.status} />
                          <AutoRetryHint item={item} />
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {item.deliveries.length === 0 ? (
                          <span
                            className="font-mono text-xs text-muted-foreground"
                            title={item.current_node_label ?? undefined}
                          >
                            {item.current_node_label
                              ? item.current_node_label.split(" / ").pop() ??
                                item.current_node_label
                              : "—"}
                          </span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {item.deliveries.map((d) => (
                              <span
                                key={d.id}
                                className="inline-flex items-center gap-1.5"
                              >
                                <span className="max-w-32 truncate font-mono text-[11px] text-muted-foreground">
                                  {d.instance_label.split(" / ").pop() ??
                                    d.instance_label}
                                </span>
                                <PushDeliveryStatusBadge status={d.status} />
                              </span>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(
                          item.updated_at,
                          getIntlLocale(i18n.language),
                        )}
                      </TableCell>
                      <TableCell className="pr-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {item.status === "uncertain" && (
                            <Button
                              size="sm"
                              variant="warning"
                              onClick={() =>
                                setConfirmUncertain({ item, action: "resend" })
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
                              disabled={retryItem.isPending}
                              onClick={() => void handleRetryItem(item.id)}
                            >
                              <RotateCcw data-icon="inline-start" />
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
                                  onClick={() => setSnapshotItem(item)}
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
                                {item.status === "uncertain" && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      setConfirmUncertain({
                                        item,
                                        action: "ignore",
                                      })
                                    }
                                  >
                                    <Ban />
                                    {t("executions.uncertainIgnore")}
                                  </DropdownMenuItem>
                                )}
                                {item.status === "failed" && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      void handleDismissItem(item.id)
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
                  ))}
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
                {formatDateTime(
                  run.started_at,
                  getIntlLocale(i18n.language),
                )}
                <span className="mx-1.5 opacity-40">·</span>
                {t("executions.durationLabel", {
                  duration: formatDurationMs(run.duration_ms),
                })}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] break-all">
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
                <h4 className="text-xs font-medium tracking-wide text-muted-foreground">
                  {t("executions.nodeTimeline")}
                </h4>
                <div className="relative flex flex-col gap-2.5 pl-5 before:absolute before:top-4 before:bottom-4 before:left-[7px] before:w-px before:bg-border">
                  {(run.node_executions ?? []).map((ne) => (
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
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            #{ne.node_index + 1}
                          </span>
                          <RoleBadge role={ne.role} />
                          <span className="font-mono text-xs font-medium">
                            {ne.instance_label}
                          </span>
                        </div>
                        <NodeStatusBadge status={ne.status} />
                      </div>
                      <div className="flex flex-wrap gap-3 font-mono text-[11px] text-muted-foreground tabular-nums">
                        <span>{formatDurationMs(ne.duration_ms)}</span>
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
                        <p className="rounded-md bg-destructive/8 px-2 py-1 font-mono text-xs text-destructive">
                          {ne.error_message}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {runItemsTotal > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-medium tracking-wide text-muted-foreground">
                      {t("executions.relatedItems")}
                    </h4>
                    <Badge variant="muted" className="h-4.5 px-1.5 font-mono text-[10px] tabular-nums">
                      {runItemsTotal}
                    </Badge>
                  </div>
                  <div className="flex flex-col overflow-hidden rounded-lg border border-card-border bg-card">
                    <div className="flex flex-col divide-y divide-border/60">
                      {runItems.map((item) => {
                        const title =
                          item.preview_title?.trim() ||
                          item.preview_excerpt?.trim() ||
                          t("messages.untitled");
                        const metaParts = [
                          item.current_node_label?.trim() || null,
                          item.deliveries.length > 0
                            ? t("executions.deliveryCount", {
                                count: item.deliveries.length,
                              })
                            : null,
                          item.id.slice(0, 8),
                        ].filter(Boolean);
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35"
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span
                                className={cn(
                                  "truncate text-[13px] font-medium",
                                  !item.preview_title?.trim() &&
                                    !item.preview_excerpt?.trim() &&
                                    "text-muted-foreground",
                                )}
                              >
                                {title}
                              </span>
                              <span className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                                {metaParts.join(" · ")}
                              </span>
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
  onClose,
}: {
  item: FlowItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");

  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("executions.snapshotTitle")}</span>
            {item && <ItemStatusBadge status={item.status} />}
            {item && <AutoRetryHint item={item} className="font-normal" />}
          </DialogTitle>
          <DialogDescription>
            {item?.preview_title} — {t("executions.snapshotDesc")}
          </DialogDescription>
        </DialogHeader>

        {item && (
          <ScrollArea className="-mx-4 -mb-4 max-h-[70vh] border-t border-border/60 bg-background/40">
            <div className="flex min-w-0 flex-col gap-5 px-5 py-4">
              {/* Per-pusher deliveries */}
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
                    {item.deliveries.map((del) => (
                      <div
                        key={del.id}
                        className={cn(
                          "flex flex-col gap-2 rounded-lg border bg-card p-3",
                          del.status === "dry_run" && "border-info/35 bg-info/6",
                          del.status === "uncertain" &&
                            "border-warning/35 bg-warning-subtle/50",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Badge
                              variant="outline"
                              className="font-mono tabular-nums"
                            >
                              #{del.node_index + 1}
                            </Badge>
                            <span className="truncate font-mono text-xs font-medium">
                              {del.instance_label}
                            </span>
                            <PushDeliveryStatusBadge status={del.status} />
                          </div>
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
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
                          <p className="rounded-md bg-destructive/8 px-2 py-1 font-mono text-xs text-destructive">
                            {del.last_error}
                          </p>
                        )}
                        {del.payload && (
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              {del.status === "dry_run"
                                ? t("executions.dryRunPayloadTitle")
                                : t("executions.deliveryPayloadTitle")}
                            </span>
                            <pre className="max-h-60 overflow-y-auto rounded-md border bg-background p-2.5 font-mono text-[11px] break-words whitespace-pre-wrap">
                              {JSON.stringify(del.payload, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    ))}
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
                  {(item.snapshots ?? []).map((snap, idx) => (
                    <div
                      key={`${snap.instance_id}-${idx}`}
                      className="flex flex-col gap-2.5 rounded-lg border bg-card p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className="font-mono tabular-nums"
                          >
                            #{snap.node_index + 1}
                          </Badge>
                          <RoleBadge role={snap.role} />
                          <span className="font-mono text-xs font-medium">
                            {snap.instance_label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums">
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
                        <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                          {t("executions.droppedReason", {
                            reason: snap.reason,
                          })}
                        </p>
                      )}

                      {snap.error && (
                        <p className="rounded-md bg-destructive/8 px-2.5 py-1.5 font-mono text-xs text-destructive">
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
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}
