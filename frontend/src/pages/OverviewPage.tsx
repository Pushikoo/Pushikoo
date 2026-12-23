import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Puzzle,
  Wrench,
} from "lucide-react";
import {
  useCronsQuery,
  useFlowRunsQuery,
  useFlowsQuery,
  useInstancesQuery,
  usePluginsQuery,
  useSummaryQuery,
} from "@/api/hooks";
import type { PluginInfo } from "@/api/types";
import { EmptyState, PageHeader } from "@/components/common/StateViews";
import {
  PluginStatusBadge,
  RunStatusBadge,
} from "@/components/common/StatusBadges";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { shortPluginName } from "@/lib/pluginName";
import { formatDateTime, formatDurationMs, getIntlLocale } from "@/lib/utils";

function isAbnormalPlugin(plugin: PluginInfo): boolean {
  return (
    !plugin.registered ||
    plugin.status !== "online" ||
    plugin.duplicate_instance ||
    plugin.needs_config_fix
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite">
      <Skeleton className="h-7 w-28" />
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
            <Skeleton className="h-4 w-28" />
            {Array.from({ length: 4 }).map((__, j) => (
              <Skeleton key={j} className="h-12 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

interface AttentionItem {
  key: string;
  to: string;
  icon: React.ReactNode;
  title: string;
  description?: string;
  actionLabel: string;
}

export function OverviewPage() {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);
  const pluginsQuery = usePluginsQuery();
  const instancesQuery = useInstancesQuery();
  const flowsQuery = useFlowsQuery();
  const cronsQuery = useCronsQuery();
  const runsQuery = useFlowRunsQuery({ limit: 6, offset: 0 });
  const summaryQuery = useSummaryQuery();

  const isInitialLoading = (q: {
    data: unknown;
    errorUpdateCount: number;
    isLoading: boolean;
  }) => q.isLoading && q.data === undefined && q.errorUpdateCount === 0;

  if (
    isInitialLoading(pluginsQuery) ||
    isInitialLoading(flowsQuery) ||
    isInitialLoading(runsQuery) ||
    isInitialLoading(instancesQuery) ||
    isInitialLoading(summaryQuery)
  ) {
    return <OverviewSkeleton />;
  }

  const hasFailedWithoutData = (q: {
    data: unknown;
    isError: boolean;
    errorUpdateCount: number;
  }) => q.data === undefined && (q.isError || q.errorUpdateCount > 0);

  const failedQueries = [
    pluginsQuery,
    instancesQuery,
    flowsQuery,
    cronsQuery,
    runsQuery,
    summaryQuery,
  ].filter((q) => q.isError || hasFailedWithoutData(q));
  const pluginsFailed = hasFailedWithoutData(pluginsQuery);
  const instancesFailed = hasFailedWithoutData(instancesQuery);
  const flowsFailed = hasFailedWithoutData(flowsQuery);
  const cronsFailed = hasFailedWithoutData(cronsQuery);
  const runsFailed = hasFailedWithoutData(runsQuery);
  const summaryFailed = hasFailedWithoutData(summaryQuery);
  const isRetryingFailed = failedQueries.some((q) => q.isFetching);

  const handleRetryFailed = () => {
    void Promise.all(failedQueries.map((q) => q.refetch()));
  };

  const plugins = pluginsQuery.data ?? [];
  const instances = instancesQuery.data ?? [];
  const flows = flowsQuery.data ?? [];
  const crons = cronsQuery.data ?? [];
  const runs = runsQuery.data?.items ?? [];
  const summary = summaryQuery.data;

  const onlineCount = plugins.filter((p) => p.status === "online").length;
  const offlineCount = plugins.filter((p) => p.status === "offline").length;
  const incompatibleCount = plugins.filter(
    (p) => p.status === "incompatible",
  ).length;
  const unregisteredCount = plugins.filter((p) => !p.registered).length;
  const unknownCount = plugins.filter(
    (p) => p.registered && p.status === "unknown",
  ).length;
  const duplicatePlugins = plugins.filter((p) => p.duplicate_instance);
  const needsFix = instances.filter((i) => i.needs_config_fix);
  const uncertainCount = summary?.items_uncertain ?? 0;
  const failedCount = summary?.items_failed ?? 0;
  const openAlertsCount = summary?.alerts_open ?? 0;
  const failedDeliveries = summary?.alert_deliveries_failed ?? 0;
  const enabledCrons = crons.filter((c) => c.enabled).length;

  const pluginIssueParts: string[] = [];
  if (offlineCount > 0) {
    pluginIssueParts.push(t("overview.issueOffline", { count: offlineCount }));
  }
  if (incompatibleCount > 0) {
    pluginIssueParts.push(
      t("overview.issueIncompatible", { count: incompatibleCount }),
    );
  }
  if (unregisteredCount > 0) {
    pluginIssueParts.push(
      t("overview.issueUnregistered", { count: unregisteredCount }),
    );
  }
  if (unknownCount > 0) {
    pluginIssueParts.push(t("overview.issueUnknown", { count: unknownCount }));
  }
  const hasPluginIssues = pluginIssueParts.length > 0;
  const attentionTotal = uncertainCount + failedCount;

  // Single consolidated "Needs attention" list (OV-2 / D-3)
  const attentionItems: AttentionItem[] = [];
  if (!summaryFailed && uncertainCount > 0) {
    attentionItems.push({
      key: "uncertain",
      to: "/executions?tab=items&status=uncertain",
      icon: <AlertTriangle className="size-4 text-warning" />,
      title: `${t("overview.uncertainTitle")} (${uncertainCount})`,
      description: t("overview.uncertainDesc"),
      actionLabel: t("overview.goHandle"),
    });
  }
  if (!summaryFailed && failedCount > 0) {
    attentionItems.push({
      key: "failed-items",
      to: "/executions?tab=items&status=failed",
      icon: <AlertTriangle className="size-4 text-destructive" />,
      title: t("overview.failedItemsTitle"),
      description: t("overview.failedItemsDesc", { count: failedCount }),
      actionLabel: t("overview.goHandle"),
    });
  }
  if (!instancesFailed && needsFix.length > 0) {
    attentionItems.push({
      key: "needs-fix",
      to: "/instances?needsFix=1",
      icon: <Wrench className="size-4 text-warning" />,
      title: `${t("overview.needsFixTitle")} (${needsFix.length})`,
      description: `${t("overview.needsFixDesc")} ${needsFix.map((i) => i.identifier).join(", ")}`,
      actionLabel: t("overview.goFix"),
    });
  }
  if (!pluginsFailed && duplicatePlugins.length > 0) {
    attentionItems.push({
      key: "duplicate-plugins",
      to: "/plugins",
      icon: <AlertTriangle className="size-4 text-warning" />,
      title: t("overview.duplicateWarning"),
      description: duplicatePlugins
        .map((p) => shortPluginName(p.name))
        .join(", "),
      actionLabel: t("common.view"),
    });
  }
  if (!summaryFailed && failedDeliveries > 0) {
    attentionItems.push({
      key: "failed-deliveries",
      to: "/alerts",
      icon: <AlertTriangle className="size-4 text-destructive" />,
      title: t("overview.failedDeliveriesTitle"),
      description: t("overview.failedDeliveriesDesc", {
        count: failedDeliveries,
      }),
      actionLabel: t("common.view"),
    });
  }

  // OV-4: Put abnormal plugins first
  const abnormalPlugins = plugins.filter(isAbnormalPlugin);
  const allPluginsHealthy = plugins.length > 0 && abnormalPlugins.length === 0;
  const sortedPlugins = [...plugins].sort((a, b) => {
    const aBad = isAbnormalPlugin(a) ? 0 : 1;
    const bBad = isAbnormalPlugin(b) ? 0 : 1;
    if (aBad !== bBad) return aBad - bBad;
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("overview.title")} />

      {failedQueries.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle className="text-sm">
            {t("overview.partialErrorTitle")}
          </AlertTitle>
          <AlertDescription>{t("overview.partialErrorDesc")}</AlertDescription>
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              disabled={isRetryingFailed}
              onClick={handleRetryFailed}
            >
              {t("common.retry")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {/* Restrained KPI cards: big number + label + optional single status line (no icon tiles, no alert styling) */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Link
          to="/plugins"
          className="shadow-card flex flex-col gap-1.5 rounded-lg border border-card-border bg-card p-4 transition-colors hover:border-foreground/25"
        >
          <span className="text-xs font-medium text-muted-foreground">
            {t("overview.pluginsOnline")}
          </span>
          {pluginsFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <>
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="text-2xl leading-none font-semibold tracking-[-0.02em]">
                  {onlineCount}
                </span>
                <span className="text-sm font-normal text-muted-foreground">
                  / {plugins.length}
                </span>
              </div>
              {hasPluginIssues ? (
                <span className="truncate text-xs text-muted-foreground tabular-nums">
                  {pluginIssueParts.join(" · ")}
                </span>
              ) : plugins.length > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {t("overview.allOnline")}
                </span>
              ) : null}
            </>
          )}
        </Link>

        <Link
          to="/flows"
          className="shadow-card flex flex-col gap-1.5 rounded-lg border border-card-border bg-card p-4 transition-colors hover:border-foreground/25"
        >
          <span className="text-xs font-medium text-muted-foreground">
            {t("overview.activeFlows")}
          </span>
          {flowsFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <>
              <div className="text-2xl leading-none font-semibold tracking-[-0.02em] tabular-nums">
                {flows.length}
              </div>
              {cronsFailed ? (
                <span className="text-xs font-medium text-destructive">
                  {t("common.error")}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("overview.enabledCrons", { count: enabledCrons })}
                </span>
              )}
            </>
          )}
        </Link>

        <Link
          to="/executions?tab=items"
          className="shadow-card flex flex-col gap-1.5 rounded-lg border border-card-border bg-card p-4 transition-colors hover:border-foreground/25"
        >
          <span className="text-xs font-medium text-muted-foreground">
            {t("overview.attentionItems")}
          </span>
          {summaryFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <>
              <div className="text-2xl leading-none font-semibold tracking-[-0.02em] tabular-nums">
                {attentionTotal}
              </div>
              {attentionTotal > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("overview.attentionDetail", {
                    uncertain: uncertainCount,
                    failed: failedCount,
                  })}
                </span>
              )}
            </>
          )}
        </Link>

        <Link
          to="/alerts"
          className="shadow-card flex flex-col gap-1.5 rounded-lg border border-card-border bg-card p-4 transition-colors hover:border-foreground/25"
        >
          <span className="text-xs font-medium text-muted-foreground">
            {t("overview.recentAlerts")}
          </span>
          {summaryFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <>
              <div className="text-2xl leading-none font-semibold tracking-[-0.02em] tabular-nums">
                {openAlertsCount}
              </div>
              {failedDeliveries > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("overview.deliveryFailed", { count: failedDeliveries })}
                </span>
              )}
            </>
          )}
        </Link>
      </section>

      {/* Consolidated "Needs attention" list (OV-2) */}
      <Card className="gap-0 py-0">
        <CardHeader className="items-center border-b border-border/60 py-3">
          <CardTitle className="text-sm font-semibold">
            {t("overview.needsAttentionTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {attentionItems.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
              <span>{t("overview.allClear")}</span>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border/50">
              {attentionItems.map((item) => (
                <Link
                  key={item.key}
                  to={item.to}
                  className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 shrink-0" aria-hidden="true">
                      {item.icon}
                    </span>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium group-hover:text-primary">
                        {item.title}
                      </span>
                      {item.description && (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.description}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground group-hover:text-foreground">
                    {item.actionLabel}
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Lower two-column summary */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="gap-0 py-0">
          <CardHeader className="items-center border-b border-border/60 py-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Activity className="size-4 text-muted-foreground" />
              {t("overview.recentRuns")}
            </CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground hover:text-foreground"
                nativeButton={false}
                render={<Link to="/executions" />}
              >
                {t("overview.viewAll")}
                <ChevronRight data-icon="inline-end" />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="p-0">
            {runsFailed ? (
              <div className="py-10 text-center text-sm font-medium text-destructive">
                {t("common.error")}
              </div>
            ) : runs.length === 0 ? (
              <EmptyState title={t("executions.emptyRuns")} className="py-10" />
            ) : (
              <div className="flex flex-col divide-y divide-border/50">
                {runs.slice(0, 6).map((run) => (
                  <Link
                    key={run.id}
                    to={`/executions?run=${encodeURIComponent(run.id)}`}
                    className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium transition-colors group-hover:text-primary">
                          {run.flow_name}
                        </span>
                        {run.kind !== "scheduled" && (
                          <Badge variant="muted">
                            {t(`executions.runKind.${run.kind}`)}
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(run.started_at, locale)}
                        <span className="mx-1.5 opacity-40">·</span>
                        {formatDurationMs(run.duration_ms, locale)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <RunStatusBadge status={run.status} />
                      <ChevronRight className="size-3.5 text-muted-foreground/50" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="items-center border-b border-border/60 py-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Puzzle className="size-4 text-muted-foreground" />
              {t("overview.pluginHealth")}
            </CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground hover:text-foreground"
                nativeButton={false}
                render={<Link to="/plugins" />}
              >
                {t("overview.viewAll")}
                <ChevronRight data-icon="inline-end" />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="p-0">
            {pluginsFailed ? (
              <div className="py-10 text-center text-sm font-medium text-destructive">
                {t("common.error")}
              </div>
            ) : plugins.length === 0 ? (
              <EmptyState title={t("plugins.emptyTitle")} className="py-10" />
            ) : allPluginsHealthy ? (
              <div className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                <span className="tabular-nums">
                  {t("overview.allPluginsOnlineCount", { count: plugins.length })}
                </span>
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-border/50">
                {sortedPlugins.slice(0, 6).map((plugin) => (
                  <Link
                    key={plugin.name}
                    to={`/plugins?q=${encodeURIComponent(plugin.name)}`}
                    className="group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className="w-fit max-w-full truncate text-sm font-medium transition-colors group-hover:text-primary" />
                          }
                        >
                          {shortPluginName(plugin.name)}
                        </TooltipTrigger>
                        <TooltipContent>{plugin.name}</TooltipContent>
                      </Tooltip>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {plugin.version ? `v${plugin.version}` : "—"}
                        <span className="mx-1.5 opacity-40">·</span>
                        {t(`roles.${plugin.role}`)}
                      </span>
                    </div>
                    <PluginStatusBadge status={plugin.status} />
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
