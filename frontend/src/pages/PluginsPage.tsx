import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  Puzzle,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useDeletePluginMutation,
  usePluginConfigQuery,
  usePluginsQuery,
  useSavePluginConfigMutation,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";
import type { PluginInfo, PluginRole, PluginStatus } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PluginStatusBadge, RoleBadge } from "@/components/common/StatusBadges";
import { JsonSchemaForm } from "@/components/schema-form/JsonSchemaForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { cn, formatRelativeTime } from "@/lib/utils";
import { useEffect } from "react";

export function PluginsPage() {
  const { t, i18n } = useTranslation();
  const pluginsQuery = usePluginsQuery();
  const deletePlugin = useDeletePluginMutation();

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | PluginRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PluginStatus>("all");
  const [configPlugin, setConfigPlugin] = useState<PluginInfo | null>(null);
  const [pluginToDelete, setPluginToDelete] = useState<PluginInfo | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (pluginsQuery.data ?? []).filter((p) => {
      if (roleFilter !== "all" && p.role !== roleFilter) return false;
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (q && !p.name.toLowerCase().includes(q) && !(p.url ?? "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [pluginsQuery.data, search, roleFilter, statusFilter]);

  const handleDelete = async () => {
    if (!pluginToDelete) return;
    try {
      await deletePlugin.mutateAsync(pluginToDelete.name);
      toast.success(t("plugins.pluginDeleted"));
      setPluginToDelete(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("plugins.title")}
        description={t("plugins.subtitle")}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void pluginsQuery.refetch()}
            disabled={pluginsQuery.isFetching}
          >
            <RefreshCw className={pluginsQuery.isFetching ? "animate-spin" : ""} />
            {t("common.refresh")}
          </Button>
        }
      />

      {/* Filters */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("plugins.searchPlaceholder")}
            className="pl-9"
          />
        </div>
        <div className="flex gap-2">
          <Select
            value={roleFilter}
            onValueChange={(v) => setRoleFilter(v as "all" | PluginRole)}
          >
            <SelectTrigger className="w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("plugins.allRoles")}</SelectItem>
              <SelectItem value="getter">{t("roles.getter")}</SelectItem>
              <SelectItem value="processer">{t("roles.processer")}</SelectItem>
              <SelectItem value="pusher">{t("roles.pusher")}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | PluginStatus)}
          >
            <SelectTrigger className="w-[145px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("plugins.allStatuses")}</SelectItem>
              <SelectItem value="online">{t("plugins.status.online")}</SelectItem>
              <SelectItem value="offline">{t("plugins.status.offline")}</SelectItem>
              <SelectItem value="unknown">{t("plugins.status.unknown")}</SelectItem>
              <SelectItem value="incompatible">
                {t("plugins.status.incompatible")}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card>
        {pluginsQuery.isLoading ? (
          <LoadingState />
        ) : pluginsQuery.isError ? (
          <ErrorState error={pluginsQuery.error} onRetry={() => void pluginsQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Puzzle className="h-5 w-5" />}
            title={
              pluginsQuery.data?.length
                ? t("common.noResults")
                : t("plugins.emptyTitle")
            }
            description={
              pluginsQuery.data?.length ? undefined : t("plugins.emptyDesc")
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("plugins.colPlugin")}</TableHead>
                <TableHead>{t("plugins.colRole")}</TableHead>
                <TableHead>{t("plugins.colStatus")}</TableHead>
                <TableHead>{t("plugins.colVersion")}</TableHead>
                <TableHead>{t("plugins.colInFlight")}</TableHead>
                <TableHead>{t("plugins.colHeartbeat")}</TableHead>
                <TableHead className="text-right">
                  {t("plugins.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((plugin) => (
                <TableRow
                  key={plugin.name}
                  className={cn(
                    plugin.needs_config_fix && "bg-warning/8 hover:bg-warning/12",
                  )}
                >
                  <TableCell>
                    <div className="space-y-1 min-w-[220px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold">
                          {plugin.name}
                        </span>
                        {!plugin.registered && (
                          <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                            {t("plugins.unregisteredBadge")}
                          </Badge>
                        )}
                        {plugin.needs_config_fix && (
                          <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                            <AlertTriangle className="h-3 w-3" />
                            {t("instances.needsFixBadge")}
                          </Badge>
                        )}
                        {plugin.has_ui && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            {t("plugins.uiProxyEnabled")}
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {plugin.url ?? "—"} ·{" "}
                        {t("plugins.instanceCount", {
                          count: plugin.instance_count,
                        })}
                      </div>
                      {plugin.needs_config_fix && plugin.config_errors.length > 0 && (
                        <div className="text-[11px] font-mono text-destructive">
                          {plugin.config_errors.join("; ")}
                        </div>
                      )}
                      {plugin.duplicate_instance && (
                        <div className="flex items-start gap-1.5 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{t("plugins.duplicateAlert")}</span>
                        </div>
                      )}
                      {plugin.status === "incompatible" && (
                        <div className="flex items-start gap-1.5 rounded bg-warning/15 px-2 py-1 text-[11px] text-foreground dark:text-warning">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-warning" />
                          <span>
                            {t("plugins.incompatibleAlert", {
                              plugin: plugin.protocol_version,
                              host: plugin.host_protocol_version,
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={plugin.role} />
                  </TableCell>
                  <TableCell>
                    <PluginStatusBadge status={plugin.status} />
                  </TableCell>
                  <TableCell>
                    <div className="space-y-0.5 text-xs">
                      <div className="font-mono">
                        {plugin.version ? `v${plugin.version}` : "—"}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {plugin.protocol_version != null
                          ? t("plugins.protocolVersion", {
                              version: plugin.protocol_version,
                            })
                          : t("plugins.unregisteredBadge")}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    {(plugin.in_flight_calls ?? []).length > 0 ? (
                      <div className="space-y-1">
                        <Badge variant="info" className="text-[11px]">
                          <Activity className="h-3 w-3 animate-pulse" />
                          {t("plugins.inFlightCalls", {
                            count: (plugin.in_flight_calls ?? []).length,
                          })}
                        </Badge>
                        {(plugin.in_flight_calls ?? []).map((c) => (
                          <div
                            key={c.call_id}
                            className="text-[11px] font-mono text-muted-foreground"
                          >
                            {c.call_id} · {c.instance_identifier} ({c.operation})
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t("plugins.noInFlight")}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {formatRelativeTime(
                      plugin.last_heartbeat_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {plugin.has_ui && plugin.ui_url && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          asChild={!isMockMode()}
                          onClick={
                            isMockMode()
                              ? () =>
                                  toast.info(
                                    t("plugins.uiMockHint", {
                                      url: plugin.ui_url,
                                    }),
                                  )
                              : undefined
                          }
                        >
                          {isMockMode() ? (
                            <>
                              <ExternalLink className="h-3.5 w-3.5" />
                              {t("plugins.pluginUi")}
                            </>
                          ) : (
                            <a
                              href={plugin.ui_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              {t("plugins.pluginUi")}
                            </a>
                          )}
                        </Button>
                      )}
                      <Button
                        variant={plugin.needs_config_fix ? "warning" : "ghost"}
                        size="icon-sm"
                        disabled={!plugin.registered}
                        title={
                          plugin.registered
                            ? t("plugins.pluginConfig")
                            : t("plugins.unregisteredConfigDisabled")
                        }
                        aria-label={t("plugins.pluginConfig")}
                        onClick={() => plugin.registered && setConfigPlugin(plugin)}
                      >
                        <Settings2 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={t("plugins.deletePlugin")}
                        aria-label={t("plugins.deletePlugin")}
                        onClick={() => setPluginToDelete(plugin)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <PluginConfigDialog
        plugin={configPlugin}
        onClose={() => setConfigPlugin(null)}
      />

      <ConfirmDialog
        open={Boolean(pluginToDelete)}
        onOpenChange={(open) => !open && setPluginToDelete(null)}
        title={t("plugins.deleteConfirmTitle", {
          name: pluginToDelete?.name ?? "",
        })}
        description={t("plugins.deleteConfirmDesc")}
        confirmLabel={t("common.delete")}
        loading={deletePlugin.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}

function PluginConfigDialog({
  plugin,
  onClose,
}: {
  plugin: PluginInfo | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const cfgQuery = usePluginConfigQuery(
    plugin && plugin.registered ? plugin.name : null,
  );
  const saveCfg = useSavePluginConfigMutation();
  const [draft, setDraft] = useState<unknown>({});

  useEffect(() => {
    if (cfgQuery.data) {
      setDraft(cfgQuery.data.data);
    }
  }, [cfgQuery.data]);

  const schema = plugin?.config_schema ?? null;
  const hasProps =
    Boolean(schema?.properties) &&
    Object.keys(schema?.properties ?? {}).length > 0;

  const handleSave = async () => {
    if (!plugin) return;
    try {
      await saveCfg.mutateAsync({
        pluginName: plugin.name,
        payload: (draft as Record<string, unknown>) ?? {},
      });
      toast.success(t("plugins.configSaved"));
      onClose();
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={Boolean(plugin)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">
            {t("plugins.configTitle", { name: plugin?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("plugins.configDesc")}</DialogDescription>
        </DialogHeader>

        {cfgQuery.isLoading ? (
          <LoadingState className="py-8" />
        ) : cfgQuery.isError ? (
          <ErrorState error={cfgQuery.error} onRetry={() => void cfgQuery.refetch()} />
        ) : !hasProps ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            {t("plugins.noConfigFields")}
          </p>
        ) : (
          plugin && schema && (
            <div className="py-2">
              <JsonSchemaForm
                schema={schema}
                value={draft}
                onChange={setDraft}
                setSecretPaths={cfgQuery.data?.set_secret_paths ?? []}
              />
            </div>
          )
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {hasProps && (
            <Button
              onClick={() => void handleSave()}
              disabled={saveCfg.isPending}
            >
              {t("common.save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
