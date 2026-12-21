import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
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
import {
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import {
  PluginStatusBadge,
  RunStatusBadge,
} from "@/components/common/StatusBadges";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatDurationMs } from "@/lib/utils";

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
    return <LoadingState />;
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
  const duplicatePlugins = plugins.filter((p) => p.duplicate_instance);
  const needsFix = instances.filter((i) => i.needs_config_fix);
  const uncertainItems = items.filter((i) => i.status === "uncertain");
  const failedItems = items.filter((i) => i.status === "failed");
  const failedDeliveries = alerts.reduce(
    (sum, a) => sum + (a.deliveries ?? []).filter((d) => d.status === "failed").length,
    0,
  );
  const enabledCrons = crons.filter((c) => c.enabled).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("overview.title")}
        description={t("overview.subtitle")}
      />

      {/* Metric cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-5 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("overview.pluginsOnline")}</span>
              <Puzzle className="h-4 w-4" />
            </div>
            <div className="text-2xl font-semibold tracking-tight">
              {onlineCount} / {plugins.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("overview.pluginsIssues", {
                offline: offlineCount,
                incompatible: incompatibleCount,
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("overview.activeFlows")}</span>
              <GitBranch className="h-4 w-4" />
            </div>
            <div className="text-2xl font-semibold tracking-tight">
              {flows.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("overview.enabledCrons", { count: enabledCrons })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("overview.attentionItems")}</span>
              <Activity className="h-4 w-4" />
            </div>
            <div className="text-2xl font-semibold tracking-tight">
              {uncertainItems.length + failedItems.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("overview.attentionDetail", {
                uncertain: uncertainItems.length,
                failed: failedItems.length,
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("overview.recentAlerts")}</span>
              <Bell className="h-4 w-4" />
            </div>
            <div className="text-2xl font-semibold tracking-tight">
              {alerts.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("overview.deliveryFailed", { count: failedDeliveries })}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Actionable banners */}
      {(needsFix.length > 0 || uncertainItems.length > 0 || duplicatePlugins.length > 0) && (
        <div className="space-y-3">
          {uncertainItems.length > 0 && (
            <Alert variant="warning" className="items-center justify-between flex-wrap">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-medium text-sm">
                    {t("overview.uncertainTitle")} ({uncertainItems.length})
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("overview.uncertainDesc")}
                  </p>
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to="/executions?tab=items&status=uncertain">
                  {t("overview.goHandle")}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </Alert>
          )}

          {needsFix.length > 0 && (
            <Alert variant="warning" className="items-center justify-between flex-wrap">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Wrench className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-medium text-sm">
                    {t("overview.needsFixTitle")} ({needsFix.length})
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("overview.needsFixDesc")}{" "}
                    <span className="font-mono">
                      {needsFix.map((i) => i.identifier).join(", ")}
                    </span>
                  </p>
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to="/instances?needsFix=1">
                  {t("overview.goFix")}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </Alert>
          )}

          {duplicatePlugins.length > 0 && (
            <Alert variant="destructive" className="items-center justify-between flex-wrap">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-medium text-sm">
                    {t("overview.duplicateWarning")}
                  </div>
                  <p className="text-xs opacity-90">
                    {duplicatePlugins.map((p) => p.name).join(", ")}
                  </p>
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to="/plugins">
                  {t("common.view")}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </Alert>
          )}
        </div>
      )}

      {/* Lower two-column summary */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm font-semibold">
              {t("overview.recentRuns")}
            </CardTitle>
            <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
              <Link to="/executions">{t("overview.viewAll")}</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {runs.slice(0, 5).map((run) => (
              <Link
                key={run.id}
                to="/executions"
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 hover:bg-muted/40 transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium truncate">
                      {run.flow_name}
                    </span>
                    <Badge variant="muted" className="text-[10px]">
                      {t(`executions.runKind.${run.kind}`)}
                    </Badge>
                  </div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {formatDateTime(
                      run.started_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}{" "}
                    · {formatDurationMs(run.duration_ms)}
                  </div>
                </div>
                <RunStatusBadge status={run.status} />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm font-semibold">
              {t("overview.pluginHealth")}
            </CardTitle>
            <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
              <Link to="/plugins">{t("overview.viewAll")}</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {plugins.slice(0, 6).map((plugin) => (
              <div
                key={plugin.name}
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-medium truncate">
                    {plugin.name}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    v{plugin.version} · {t(`roles.${plugin.role}`)}
                  </div>
                </div>
                <PluginStatusBadge status={plugin.status} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
