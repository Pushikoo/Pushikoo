import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  Bell,
  GitBranch,
  Puzzle,
  Wrench,
} from "lucide-react";
import {
  useAlertsQuery,
  useCronsQuery,
  useFlowItemsQuery,
  useFlowRunsQuery,
  useFlowsQuery,
  useInstancesQuery,
  usePluginsQuery,
} from "@/api/hooks";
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
import { formatDateTime, formatDurationMs, getIntlLocale } from "@/lib/utils";

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-2 divide-y rounded-xl border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-2 p-4">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-7 w-16" />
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
  const runsQuery = useFlowRunsQuery();
  const itemsQuery = useFlowItemsQuery();
  const alertsQuery = useAlertsQuery();

  const isLoading =
    pluginsQuery.isLoading ||
    flowsQuery.isLoading ||
    runsQuery.isLoading ||
    instancesQuery.isLoading;

  if (isLoading) {
    return <OverviewSkeleton />;
  }

  const plugins = pluginsQuery.data ?? [];
  const instances = instancesQuery.data ?? [];
  const flows = flowsQuery.data ?? [];
  const crons = cronsQuery.data ?? [];
  const runs = runsQuery.data ?? [];
  const items = itemsQuery.data ?? [];
  const alerts = alertsQuery.data ?? [];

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
  const uncertainItems = items.filter((i) => i.status === "uncertain");
  const failedItems = items.filter((i) => i.status === "failed");
  const failedDeliveries = alerts.reduce(
    (sum, a) =>
      sum + (a.deliveries ?? []).filter((d) => d.status === "failed").length,
    0,
  );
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
  const hasAttention = uncertainItems.length + failedItems.length > 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("overview.title")} />

      {/* Unified hairline KPI strip */}
      <section className="grid grid-cols-2 divide-y overflow-hidden rounded-xl border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <Link
          to="/plugins"
          className="flex flex-col gap-1.5 p-4 transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("overview.pluginsOnline")}</span>
            <Puzzle className="size-3.5" aria-hidden="true" />
          </div>
          <div className="text-2xl font-semibold tracking-tight tabular-nums">
            {onlineCount}
            <span className="text-base font-normal text-muted-foreground">
              {" "}/ {plugins.length}
            </span>
          </div>
          {hasPluginIssues ? (
            <span className="text-xs text-warning-subtle-foreground tabular-nums">
              {pluginIssueParts.join(" · ")}
            </span>
          ) : plugins.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {t("overview.allOnline")}
            </span>
          ) : null}
        </Link>

        <Link
          to="/flows"
          className="flex flex-col gap-1.5 p-4 transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("overview.activeFlows")}</span>
            <GitBranch className="size-3.5" aria-hidden="true" />
          </div>
          <div className="text-2xl font-semibold tracking-tight tabular-nums">
            {flows.length}
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("overview.enabledCrons", { count: enabledCrons })}
          </span>
        </Link>

        <Link
          to="/executions?tab=items"
          className="flex flex-col gap-1.5 p-4 transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("overview.attentionItems")}</span>
            <Activity className="size-3.5" aria-hidden="true" />
          </div>
          <div
            className={
              hasAttention
                ? "text-2xl font-semibold tracking-tight text-destructive tabular-nums"
                : "text-2xl font-semibold tracking-tight tabular-nums"
            }
          >
            {uncertainItems.length + failedItems.length}
          </div>
          {hasAttention && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("overview.attentionDetail", {
                uncertain: uncertainItems.length,
                failed: failedItems.length,
              })}
            </span>
          )}
        </Link>

        <Link
          to="/alerts"
          className="flex flex-col gap-1.5 p-4 transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("overview.recentAlerts")}</span>
            <Bell className="size-3.5" aria-hidden="true" />
          </div>
          <div className="text-2xl font-semibold tracking-tight tabular-nums">
            {alerts.length}
          </div>
          {failedDeliveries > 0 && (
            <span className="text-xs text-destructive tabular-nums">
              {t("overview.deliveryFailed", { count: failedDeliveries })}
            </span>
          )}
        </Link>
      </section>

      {/* Actionable banners (only rendered when anomalies exist) */}
      {(needsFix.length > 0 ||
        uncertainItems.length > 0 ||
        duplicatePlugins.length > 0) && (
        <div className="flex flex-col gap-2.5">
          {uncertainItems.length > 0 && (
            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle className="tabular-nums">
                {t("overview.uncertainTitle")} ({uncertainItems.length})
              </AlertTitle>
              <AlertDescription>{t("overview.uncertainDesc")}</AlertDescription>
              <AlertAction>
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/executions?tab=items&status=uncertain" />}
                >
                  {t("overview.goHandle")}
                </Button>
              </AlertAction>
            </Alert>
          )}

          {needsFix.length > 0 && (
            <Alert variant="warning">
              <Wrench />
              <AlertTitle className="tabular-nums">
                {t("overview.needsFixTitle")} ({needsFix.length})
              </AlertTitle>
              <AlertDescription>
                {t("overview.needsFixDesc")}{" "}
                <span className="font-mono">
                  {needsFix.map((i) => i.identifier).join(", ")}
                </span>
              </AlertDescription>
              <AlertAction>
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/instances?needsFix=1" />}
                >
                  {t("overview.goFix")}
                </Button>
              </AlertAction>
            </Alert>
          )}

          {duplicatePlugins.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>{t("overview.duplicateWarning")}</AlertTitle>
              <AlertDescription className="font-mono">
                {duplicatePlugins.map((p) => p.name).join(", ")}
              </AlertDescription>
              <AlertAction>
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to="/plugins" />}
                >
                  {t("common.view")}
                </Button>
              </AlertAction>
            </Alert>
          )}
        </div>
      )}

      {/* Lower two-column summary */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3.5">
            <CardTitle className="text-sm">{t("overview.recentRuns")}</CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="xs"
                nativeButton={false}
                render={<Link to="/executions" />}
              >
                {t("overview.viewAll")}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="p-0">
            {runs.length === 0 ? (
              <EmptyState title={t("executions.emptyRuns")} className="py-8" />
            ) : (
              <div className="flex flex-col divide-y">
                {runs.slice(0, 5).map((run) => (
                  <Link
                    key={run.id}
                    to="/executions"
                    className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {run.flow_name}
                        </span>
                        {run.kind !== "scheduled" && (
                          <Badge variant="muted">
                            {t(`executions.runKind.${run.kind}`)}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(
                          run.started_at,
                          getIntlLocale(i18n.language),
                        )}
                        {"  "}
                        {formatDurationMs(run.duration_ms)}
                      </span>
                    </div>
                    <RunStatusBadge status={run.status} />
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3.5">
            <CardTitle className="text-sm">{t("overview.pluginHealth")}</CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="xs"
                nativeButton={false}
                render={<Link to="/plugins" />}
              >
                {t("overview.viewAll")}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="p-0">
            {plugins.length === 0 ? (
              <EmptyState title={t("plugins.emptyTitle")} className="py-8" />
            ) : (
              <div className="flex flex-col divide-y">
                {plugins.slice(0, 6).map((plugin) => (
                  <div
                    key={plugin.name}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-mono text-xs font-medium">
                        {plugin.name}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {plugin.version ? `v${plugin.version}` : "—"}
                        {"  "}
                        {t(`roles.${plugin.role}`)}
                      </span>
                    </div>
                    <PluginStatusBadge status={plugin.status} />
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
