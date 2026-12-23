import { useMemo, useRef, useState } from "react";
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
import {
  JsonSchemaForm,
  type JsonSchemaFormHandle,
} from "@/components/schema-form/JsonSchemaForm";
import { useConfigDraft } from "@/hooks/useConfigDraft";
import { useUrlState } from "@/hooks/useUrlState";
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
import { shortPluginName } from "@/lib/pluginName";
import { toastError } from "@/lib/toastError";
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  getIntlLocale,
} from "@/lib/utils";

function hasPluginConfigFields(plugin: PluginInfo): boolean {
  const props = plugin.config_schema?.properties;
  return Boolean(props && Object.keys(props).length > 0);
}

export function PluginsPage() {
  const { t, i18n } = useTranslation();
  const pluginsQuery = usePluginsQuery();
  const deletePlugin = useDeletePluginMutation();

  const [search, setSearch] = useUrlState("q", "");
  const [roleFilter, setRoleFilter] = useUrlState("role", "all");
  const [statusFilter, setStatusFilter] = useUrlState("status", "all");
  const [configPlugin, setConfigPlugin] = useState<PluginInfo | null>(null);
  const [pluginToDelete, setPluginToDelete] = useState<PluginInfo | null>(null);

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
      if (roleFilter !== "all" && p.role !== (roleFilter as PluginRole)) {
        return false;
      }
      if (statusFilter !== "all" && p.status !== (statusFilter as PluginStatus)) {
        return false;
      }
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !shortPluginName(p.name).toLowerCase().includes(q) &&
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
    } catch (err) {
      toastError(err, "common.deleteFailed", t);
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

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <InputGroup className="h-9 rounded-md bg-card sm:max-w-xs">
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
              onValueChange={(v) => v && setRoleFilter(v)}
            >
              <SelectTrigger className="h-9 w-36 rounded-md bg-card">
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
              onValueChange={(v) => v && setStatusFilter(v)}
            >
              <SelectTrigger className="h-9 w-36 rounded-md bg-card">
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
        {(pluginsQuery.data ?? []).length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {filtered.length} / {pluginsQuery.data?.length ?? 0}
          </span>
        )}
      </div>

      <Card className="gap-0 py-0">
        {pluginsQuery.isLoading ? (
          <TableSkeleton rows={5} cols={6} />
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
                <TableHead>{t("plugins.colHeartbeat")}</TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("plugins.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((plugin) => {
                const canConfig = plugin.registered && hasPluginConfigFields(plugin);
                const configTooltip = !plugin.registered
                  ? t("plugins.unregisteredConfigDisabled")
                  : !hasPluginConfigFields(plugin)
                    ? t("plugins.noConfigFields")
                    : t("plugins.pluginConfig");

                return (
                  <TableRow
                    key={plugin.name}
                    className={cn(
                      (plugin.needs_config_fix || plugin.duplicate_instance) &&
                        "border-l-2 border-l-warning",
                    )}
                  >
                    <TableCell className="pl-4 whitespace-normal">
                      <div className="flex max-w-96 min-w-44 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <span className="text-sm font-semibold" />
                              }
                            >
                              {shortPluginName(plugin.name)}
                            </TooltipTrigger>
                            <TooltipContent>{plugin.name}</TooltipContent>
                          </Tooltip>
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
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {plugin.url ?? "—"}
                          <span className="mx-1.5 opacity-40">·</span>
                          {t("plugins.instanceCount", {
                            count: plugin.instance_count,
                          })}
                        </span>
                        {plugin.needs_config_fix &&
                          plugin.config_errors.length > 0 && (
                            <span className="text-2xs text-destructive">
                              {plugin.config_errors.join("; ")}
                            </span>
                          )}
                        {plugin.duplicate_instance && (
                          <div className="flex items-start gap-1.5 rounded-md border border-warning/25 bg-warning-subtle/75 px-2.5 py-1 text-2xs leading-snug text-warning-subtle-foreground">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                            <span>{t("plugins.duplicateAlert")}</span>
                          </div>
                        )}
                        {plugin.status === "incompatible" && (
                          <div className="flex items-start gap-1.5 rounded-md border border-warning/25 bg-warning-subtle/75 px-2.5 py-1 text-2xs leading-snug text-warning-subtle-foreground">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                            <span>
                              {t("plugins.incompatibleAlert", {
                                plugin: plugin.protocol_version,
                                host: plugin.host_protocol_version,
                              })}
                            </span>
                          </div>
                        )}
                        {(plugin.in_flight_calls ?? []).length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <Badge variant="info">
                              <Activity />
                              {t("plugins.inFlightCalls", {
                                count: (plugin.in_flight_calls ?? []).length,
                              })}
                            </Badge>
                            {(plugin.in_flight_calls ?? []).map((c) => (
                              <span
                                key={c.call_id}
                                className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground"
                              >
                                {c.call_id} · {c.instance_identifier}
                              </span>
                            ))}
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
                        <span>{plugin.version ? `v${plugin.version}` : "—"}</span>
                        {plugin.status === "incompatible" &&
                          plugin.protocol_version != null && (
                            <span className="text-2xs text-warning-subtle-foreground">
                              {t("plugins.protocolVersion", {
                                version: plugin.protocol_version,
                              })}
                            </span>
                          )}
                      </div>
                    </TableCell>
                    <TableCell
                      className="text-xs text-muted-foreground tabular-nums"
                      title={
                        plugin.last_heartbeat_at
                          ? formatDateTime(
                              plugin.last_heartbeat_at,
                              getIntlLocale(i18n.language),
                            )
                          : undefined
                      }
                    >
                      {formatRelativeTime(
                        plugin.last_heartbeat_at,
                        getIntlLocale(i18n.language),
                      )}
                    </TableCell>
                    <TableCell className="sticky right-0 bg-card pr-4 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {plugin.has_ui &&
                          plugin.ui_url &&
                          (isMockMode() ? (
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
                          ))}
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="inline-flex">
                                <Button
                                  variant={
                                    plugin.needs_config_fix ? "warning" : "ghost"
                                  }
                                  size="icon-sm"
                                  disabled={!canConfig}
                                  aria-label={t("plugins.pluginConfig")}
                                  onClick={() => canConfig && setConfigPlugin(plugin)}
                                >
                                  <Settings2 />
                                </Button>
                              </span>
                            }
                          />
                          <TooltipContent>{configTooltip}</TooltipContent>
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
                          <TooltipContent>
                            {t("plugins.deletePlugin")}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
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
        variant="destructive"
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
  const formRef = useRef<JsonSchemaFormHandle>(null);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const cfgQuery = usePluginConfigQuery(
    plugin && plugin.registered ? plugin.name : null,
  );
  const saveCfg = useSavePluginConfigMutation();
  const { draft, setDraft, formKey, isReady, isDirty } = useConfigDraft(
    plugin ? plugin.name : null,
    cfgQuery.data?.data,
  );

  const schema = plugin?.config_schema ?? null;
  const hasProps =
    Boolean(schema?.properties) &&
    Object.keys(schema?.properties ?? {}).length > 0;

  const closeClean = () => {
    setHasSubmitted(false);
    setConfirmDiscard(false);
    onClose();
  };

  const requestClose = () => {
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      closeClean();
    }
  };

  const handleSave = async () => {
    if (!plugin) return;
    setHasSubmitted(true);
    if (formRef.current) {
      const errorCount = formRef.current.validate();
      if (errorCount > 0) {
        toast.add({
          title: t("instances.validationErrorsCount", { count: errorCount }),
          type: "error",
        });
        return;
      }
    }
    try {
      await saveCfg.mutateAsync({
        pluginName: plugin.name,
        payload: (draft as Record<string, unknown>) ?? {},
      });
      toast.add({ title: t("plugins.configSaved"), type: "success" });
      closeClean();
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  return (
    <>
      <Dialog
        open={Boolean(plugin)}
        onOpenChange={(open) => !open && requestClose()}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-base">
              {t("plugins.configTitle", {
                name: plugin ? shortPluginName(plugin.name) : "",
              })}
            </DialogTitle>
            {hasProps && (
              <DialogDescription>{t("plugins.configDesc")}</DialogDescription>
            )}
          </DialogHeader>

          {cfgQuery.isLoading || (hasProps && !cfgQuery.isError && !isReady) ? (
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
            schema &&
            formKey && (
              <ScrollArea className="-mx-4 -mb-4 max-h-[64vh] border-t border-border/60 bg-background/40">
                <div className="px-5 py-4">
                  <JsonSchemaForm
                    ref={formRef}
                    key={formKey}
                    schema={schema}
                    value={draft}
                    onChange={setDraft}
                    setSecretPaths={cfgQuery.data?.set_secret_paths ?? []}
                    liveValidate={hasSubmitted}
                  />
                </div>
              </ScrollArea>
            )
          )}

          <DialogFooter>
            <Button variant="outline" onClick={closeClean}>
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

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={(open) => !open && setConfirmDiscard(false)}
        title={t("common.discardChangesTitle")}
        description={t("common.discardChangesDesc")}
        confirmLabel={t("common.discard")}
        cancelLabel={t("common.keepEditing")}
        variant="destructive"
        onConfirm={closeClean}
      />
    </>
  );
}
