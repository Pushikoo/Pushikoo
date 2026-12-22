import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  ChevronRight,
  Download,
  GitBranch,
  Puzzle,
  Send,
  SlidersHorizontal,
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
import type { PluginRole } from "@/api/types";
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
import { cn, formatDateTime, formatDurationMs, getIntlLocale } from "@/lib/utils";

function roleTile(role: PluginRole) {
  if (role === "getter") {
    return {
      icon: <Download className="size-3.5" />,
      className: "bg-info/12 text-info ring-info/20",
    };
  }
  if (role === "processer") {
    return {
      icon: <SlidersHorizontal className="size-3.5" />,
      className: "bg-secondary text-secondary-foreground ring-border",
    };
  }
  return {
    icon: <Send className="size-3.5" />,
    className: "bg-primary/12 text-primary ring-primary/20",
  };
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-36" />
      </div>
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="size-8 rounded-lg" />
            </div>
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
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

export function OverviewPage() {
  const { t, i18n } = useTranslation();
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
    pluginIssueParts.push(
      t("overview.issueOffline", { count: offlineCount }),
    );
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
    pluginIssueParts.push(
      t("overview.issueUnknown", { count: unknownCount }),
    );
  }
  const hasPluginIssues = pluginIssueParts.length > 0;
  const attentionTotal = uncertainCount + failedCount;
  const hasAttention = attentionTotal > 0;

  const totalPlugins = Math.max(plugins.length, 1);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("overview.title")} />

      {failedQueries.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle className="text-[13px]">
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

      {/* 4 elevated modern KPI stat cards */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Link
          to="/plugins"
          className="group shadow-card relative flex flex-col justify-between gap-3 rounded-xl border border-card-border bg-card p-4 transition-all hover:border-primary/45 hover:shadow-md"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("overview.pluginsOnline")}
            </span>
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-primary/15 transition-colors group-hover:bg-primary/15">
              <Puzzle className="size-4" aria-hidden="true" />
            </span>
          </div>
          {pluginsFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="text-[28px] leading-none font-semibold tracking-[-0.03em]">
                  {onlineCount}
                </span>
                <span className="text-sm font-normal text-muted-foreground">
                  / {plugins.length}
                </span>
              </div>
              {plugins.length > 0 && (
                <div
                  className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                >
                  {onlineCount > 0 && (
                    <div
                      className="h-full bg-success transition-all"
                      style={{ width: `${(onlineCount / totalPlugins) * 100}%` }}
                    />
                  )}
                  {incompatibleCount > 0 && (
                    <div
                      className="h-full bg-warning transition-all"
                      style={{ width: `${(incompatibleCount / totalPlugins) * 100}%` }}
                    />
                  )}
                  {offlineCount > 0 && (
                    <div
                      className="h-full bg-destructive transition-all"
                      style={{ width: `${(offlineCount / totalPlugins) * 100}%` }}
                    />
                  )}
                </div>
              )}
              {hasPluginIssues ? (
                <span className="truncate text-xs text-warning-subtle-foreground tabular-nums">
                  {pluginIssueParts.join(" · ")}
                </span>
              ) : plugins.length > 0 ? (
                <span className="text-xs text-success">
                  {t("overview.allOnline")}
                </span>
              ) : null}
            </div>
          )}
        </Link>

        <Link
          to="/flows"
          className="group shadow-card relative flex flex-col justify-between gap-3 rounded-xl border border-card-border bg-card p-4 transition-all hover:border-info/45 hover:shadow-md"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("overview.activeFlows")}
            </span>
            <span className="flex size-8 items-center justify-center rounded-lg bg-info/10 text-info ring-1 ring-inset ring-info/15 transition-colors group-hover:bg-info/15">
              <GitBranch className="size-4" aria-hidden="true" />
            </span>
          </div>
          {flowsFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="text-[28px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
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
            </div>
          )}
        </Link>

        <Link
          to="/executions?tab=items"
          className={cn(
            "group shadow-card relative flex flex-col justify-between gap-3 rounded-xl border border-card-border bg-card p-4 transition-all hover:shadow-md",
            !summaryFailed && hasAttention
              ? "hover:border-destructive/45"
              : "hover:border-foreground/20",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("overview.attentionItems")}
            </span>
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
                !summaryFailed && hasAttention
                  ? "bg-destructive/10 text-destructive ring-destructive/20"
                  : "bg-muted text-muted-foreground ring-border",
              )}
            >
              <Activity className="size-4" aria-hidden="true" />
            </span>
          </div>
          {summaryFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div
                className={cn(
                  "text-[28px] leading-none font-semibold tracking-[-0.03em] tabular-nums",
                  hasAttention && "text-destructive",
                )}
              >
                {attentionTotal}
              </div>
              {hasAttention ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("overview.attentionDetail", {
                    uncertain: uncertainCount,
                    failed: failedCount,
                  })}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </div>
          )}
        </Link>

        <Link
          to="/alerts"
          className={cn(
            "group shadow-card relative flex flex-col justify-between gap-3 rounded-xl border border-card-border bg-card p-4 transition-all hover:shadow-md",
            !summaryFailed && failedDeliveries > 0
              ? "hover:border-warning/50"
              : "hover:border-foreground/20",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("overview.recentAlerts")}
            </span>
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
                !summaryFailed && failedDeliveries > 0
                  ? "bg-warning-subtle text-warning-subtle-foreground ring-warning/25"
                  : "bg-muted text-muted-foreground ring-border",
              )}
            >
              <Bell className="size-4" aria-hidden="true" />
            </span>
          </div>
          {summaryFailed ? (
            <div className="text-sm font-medium text-destructive">
              {t("common.error")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="text-[28px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
                {openAlertsCount}
              </div>
              {failedDeliveries > 0 ? (
                <span className="text-xs font-medium text-destructive tabular-nums">
                  {t("overview.deliveryFailed", { count: failedDeliveries })}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </div>
          )}
        </Link>
      </section>

      {/* Compact left-accented actionable banners */}
      {((!instancesFailed && needsFix.length > 0) ||
        (!summaryFailed && uncertainCount > 0) ||
        (!pluginsFailed && duplicatePlugins.length > 0)) && (
        <div className="flex flex-col gap-2">
          {!summaryFailed && uncertainCount > 0 && (
            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle className="text-[13px] tabular-nums">
                {t("overview.uncertainTitle")} ({uncertainCount})
              </AlertTitle>
              <AlertDescription>{t("overview.uncertainDesc")}</AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/executions?tab=items&status=uncertain" />}
                >
                  {t("overview.goHandle")}
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
              </AlertAction>
            </Alert>
          )}

          {!instancesFailed && needsFix.length > 0 && (
            <Alert variant="warning">
              <Wrench />
              <AlertTitle className="text-[13px] tabular-nums">
                {t("overview.needsFixTitle")} ({needsFix.length})
              </AlertTitle>
              <AlertDescription>
                {t("overview.needsFixDesc")}{" "}
                <span className="rounded bg-background/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground ring-1 ring-border/70">
                  {needsFix.map((i) => i.identifier).join(", ")}
                </span>
              </AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/instances?needsFix=1" />}
                >
                  {t("overview.goFix")}
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
              </AlertAction>
            </Alert>
          )}

          {!pluginsFailed && duplicatePlugins.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle className="text-[13px]">
                {t("overview.duplicateWarning")}
              </AlertTitle>
              <AlertDescription className="font-mono text-xs text-foreground">
                {duplicatePlugins.map((p) => p.name).join(", ")}
              </AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/plugins" />}
                >
                  {t("common.view")}
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
              </AlertAction>
            </Alert>
          )}
        </div>
      )}

      {/* Lower two-column balanced summary */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="gap-0 py-0">
          <CardHeader className="items-center border-b border-border/55 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[13.5px] font-semibold">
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
                    to="/executions"
                    className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium group-hover:text-primary transition-colors">
                          {run.flow_name}
                        </span>
                        {run.kind !== "scheduled" && (
                          <Badge variant="muted" className="h-4.5 px-1.5 text-[10px]">
                            {t(`executions.runKind.${run.kind}`)}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {formatDateTime(
                          run.started_at,
                          getIntlLocale(i18n.language),
                        )}
                        <span className="mx-1.5 opacity-40">·</span>
                        {formatDurationMs(run.duration_ms)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <RunStatusBadge status={run.status} />
                      <ChevronRight className="size-3.5 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="items-center border-b border-border/55 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[13.5px] font-semibold">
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
            ) : (
              <div className="flex flex-col divide-y divide-border/50">
                {plugins.slice(0, 6).map((plugin) => {
                  const tile = roleTile(plugin.role);
                  return (
                    <Link
                      key={plugin.name}
                      to={`/plugins?q=${encodeURIComponent(plugin.name)}`}
                      className="group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn(
                            "flex size-7 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset",
                            tile.className,
                          )}
                          aria-hidden="true"
                        >
                          {tile.icon}
                        </span>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate font-mono text-xs font-medium group-hover:text-primary transition-colors">
                            {plugin.name}
                          </span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {plugin.version ? `v${plugin.version}` : "—"}
                            <span className="mx-1.5 opacity-40">·</span>
                            {t(`roles.${plugin.role}`)}
                          </span>
                        </div>
                      </div>
                      <PluginStatusBadge status={plugin.status} />
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
