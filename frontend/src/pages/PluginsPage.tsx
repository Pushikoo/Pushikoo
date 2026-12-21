import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { toast } from "@/components/ui/toast";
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
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PluginStatusBadge, RoleBadge } from "@/components/common/StatusBadges";
import { JsonSchemaForm } from "@/components/schema-form/JsonSchemaForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, formatRelativeTime } from "@/lib/utils";

export function PluginsPage() {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  const pluginsQuery = usePluginsQuery();
  const deletePlugin = useDeletePluginMutation();

  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const [roleFilter, setRoleFilter] = useState<"all" | PluginRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PluginStatus>("all");
  const [configPlugin, setConfigPlugin] = useState<PluginInfo | null>(null);
  const [pluginToDelete, setPluginToDelete] = useState<PluginInfo | null>(null);

  useEffect(() => {
    const q = searchParams.get("q");
    if (q !== null) setSearch(q);
  }, [searchParams]);

  const roleItems = [
    { value: "all", label: t("plugins.allRoles") },
    { value: "getter", label: t("roles.getter") },
    { value: "processer", label: t("roles.processer") },
    { value: "pusher", label: t("roles.pusher") },
  ];

  const statusItems = [
    { value: "all", label: t("plugins.allStatuses") },
    { value: "online", label: t("plugins.status.online") },
    { value: "offline", label: t("plugins.status.offline") },
    { value: "unknown", label: t("plugins.status.unknown") },
    { value: "incompatible", label: t("plugins.status.incompatible") },
  ];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (pluginsQuery.data ?? []).filter((p) => {
      if (roleFilter !== "all" && p.role !== roleFilter) return false;
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !(p.url ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [pluginsQuery.data, search, roleFilter, statusFilter]);

  const handleDelete = async () => {
    if (!pluginToDelete) return;
    try {
      await deletePlugin.mutateAsync(pluginToDelete.name);
      toast.add({ title: t("plugins.pluginDeleted"), type: "success" });
      setPluginToDelete(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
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
            {pluginsQuery.isFetching ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {t("common.refresh")}
          </Button>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <InputGroup className="sm:max-w-xs">
          <InputGroupAddon align="inline-start">
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("plugins.searchPlaceholder")}
          />
        </InputGroup>
        <div className="flex gap-2">
          <Select
            items={roleItems}
            value={roleFilter}
            onValueChange={(v) => v && setRoleFilter(v as "all" | PluginRole)}
          >
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {roleItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            items={statusItems}
            value={statusFilter}
            onValueChange={(v) =>
              v && setStatusFilter(v as "all" | PluginStatus)
            }
          >
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {statusItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="gap-0 py-0">
        {pluginsQuery.isLoading ? (
          <TableSkeleton rows={5} cols={7} />
        ) : pluginsQuery.isError ? (
          <ErrorState
            error={pluginsQuery.error}
            onRetry={() => void pluginsQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Puzzle />}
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
                <TableHead className="pl-4">{t("plugins.colPlugin")}</TableHead>
                <TableHead>{t("plugins.colRole")}</TableHead>
                <TableHead>{t("plugins.colStatus")}</TableHead>
                <TableHead>{t("plugins.colVersion")}</TableHead>
                <TableHead>{t("plugins.colInFlight")}</TableHead>
                <TableHead>{t("plugins.colHeartbeat")}</TableHead>
                <TableHead className="pr-4 text-right">
                  {t("plugins.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((plugin) => (
                <TableRow
                  key={plugin.name}
                  className={cn(
                    plugin.needs_config_fix && "bg-warning-subtle/40 hover:bg-warning-subtle/60",
                  )}
                >
                  <TableCell className="pl-4 whitespace-normal">
                    <div className="flex max-w-80 min-w-44 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold">
                          {plugin.name}
                        </span>
                        {!plugin.registered && (
                          <Badge variant="warning">
                            {t("plugins.unregisteredBadge")}
                          </Badge>
                        )}
                        {plugin.needs_config_fix && (
                          <Badge variant="warning">
                            <AlertTriangle />
                            {t("instances.needsFixBadge")}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {plugin.url ?? "—"}
                        {"  "}
                        {t("plugins.instanceCount", {
                          count: plugin.instance_count,
                        })}
                      </span>
                      {plugin.needs_config_fix &&
                        plugin.config_errors.length > 0 && (
                          <span className="font-mono text-[11px] text-destructive">
                            {plugin.config_errors.join("; ")}
                          </span>
                        )}
                      {plugin.duplicate_instance && (
                        <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <span>{t("plugins.duplicateAlert")}</span>
                        </div>
                      )}
                      {plugin.status === "incompatible" && (
                        <div className="flex items-start gap-1.5 rounded-md bg-warning-subtle px-2 py-1 text-[11px] text-warning-subtle-foreground">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {t("plugins.incompatibleAlert", {
                              plugin: plugin.protocol,
                              host: plugin.host_protocol,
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
                    <div className="flex flex-col gap-0.5 text-xs tabular-nums">
                      <span className="font-mono">
                        {plugin.version ? `v${plugin.version}` : "—"}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {plugin.protocol != null
                          ? t("plugins.protocolVersion", {
                              version: plugin.protocol,
                            })
                          : t("plugins.unregisteredBadge")}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {(plugin.in_flight_calls ?? []).length > 0 ? (
                      <div className="flex max-w-48 flex-col gap-1">
                        <Badge variant="info">
                          <Activity className="animate-pulse" />
                          {t("plugins.inFlightCalls", {
                            count: (plugin.in_flight_calls ?? []).length,
                          })}
                        </Badge>
                        {(plugin.in_flight_calls ?? []).map((c) => (
                          <span
                            key={c.call_id}
                            className="truncate font-mono text-[11px] text-muted-foreground"
                          >
                            {c.call_id} {c.instance_identifier}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                    {formatRelativeTime(
                      plugin.last_heartbeat_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell className="pr-4 whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      {plugin.has_ui && plugin.ui_url && (
                        isMockMode() ? (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() =>
                              toast.add({
                                title: t("plugins.uiMockHint", {
                                  url: plugin.ui_url,
                                }),
                                type: "info",
                              })
                            }
                          >
                            <ExternalLink data-icon="inline-start" />
                            {t("plugins.pluginUi")}
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="xs"
                            nativeButton={false}
                            render={
                              <a
                                href={plugin.ui_url}
                                target="_blank"
                                rel="noopener noreferrer"
                              />
                            }
                          >
                            <ExternalLink data-icon="inline-start" />
                            {t("plugins.pluginUi")}
                          </Button>
                        )
                      )}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant={
                                plugin.needs_config_fix ? "warning" : "ghost"
                              }
                              size="icon-sm"
                              disabled={!plugin.registered}
                              title={
                                plugin.registered
                                  ? t("plugins.pluginConfig")
                                  : t("plugins.unregisteredConfigDisabled")
                              }
                              aria-label={t("plugins.pluginConfig")}
                              onClick={() =>
                                plugin.registered && setConfigPlugin(plugin)
                              }
                            />
                          }
                        >
                          <Settings2 />
                        </TooltipTrigger>
                        <TooltipContent>
                          {plugin.registered
                            ? t("plugins.pluginConfig")
                            : t("plugins.unregisteredConfigDisabled")}
                        </TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("plugins.deletePlugin")}
                              onClick={() => setPluginToDelete(plugin)}
                            />
                          }
                        >
                          <Trash2 className="text-muted-foreground hover:text-destructive" />
                        </TooltipTrigger>
                        <TooltipContent>{t("plugins.deletePlugin")}</TooltipContent>
                      </Tooltip>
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
      toast.add({ title: t("plugins.configSaved"), type: "success" });
      onClose();
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <Dialog open={Boolean(plugin)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">
            {t("plugins.configTitle", { name: plugin?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("plugins.configDesc")}</DialogDescription>
        </DialogHeader>

        {cfgQuery.isLoading ? (
          <LoadingState className="py-8" />
        ) : cfgQuery.isError ? (
          <ErrorState
            error={cfgQuery.error}
            onRetry={() => void cfgQuery.refetch()}
          />
        ) : !hasProps ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("plugins.noConfigFields")}
          </p>
        ) : (
          plugin &&
          schema && (
            <ScrollArea className="max-h-[60vh] pr-3">
              <JsonSchemaForm
                schema={schema}
                value={draft}
                onChange={setDraft}
                setSecretPaths={cfgQuery.data?.set_secret_paths ?? []}
              />
            </ScrollArea>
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
              {saveCfg.isPending && <Spinner data-icon="inline-start" />}
              {t("common.save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
