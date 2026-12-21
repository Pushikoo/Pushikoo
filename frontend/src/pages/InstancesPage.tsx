import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ExternalLink,
  Plus,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useCreateInstanceMutation,
  useDeleteInstanceMutation,
  useInstanceConfigQuery,
  useInstancesQuery,
  usePluginsQuery,
  useSaveInstanceConfigMutation,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";
import type { PluginInfo, PluginInstance, PluginRole } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { RoleBadge } from "@/components/common/StatusBadges";
import { JsonSchemaForm } from "@/components/schema-form/JsonSchemaForm";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { cn, formatDateTime } from "@/lib/utils";

export function InstancesPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const pluginsQuery = usePluginsQuery();
  const instancesQuery = useInstancesQuery();
  const deleteInstance = useDeleteInstanceMutation();

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | PluginRole>("all");
  const [onlyNeedsFix, setOnlyNeedsFix] = useState(
    searchParams.get("needsFix") === "1",
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [editingInstance, setEditingInstance] = useState<PluginInstance | null>(
    null,
  );
  const [deletingInstance, setDeletingInstance] =
    useState<PluginInstance | null>(null);

  const pluginMap = useMemo(() => {
    const map: Record<string, PluginInfo> = {};
    for (const p of pluginsQuery.data ?? []) map[p.name] = p;
    return map;
  }, [pluginsQuery.data]);

  const needsFixCount = useMemo(
    () => (instancesQuery.data ?? []).filter((i) => i.needs_config_fix).length,
    [instancesQuery.data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (instancesQuery.data ?? []).filter((inst) => {
      if (onlyNeedsFix && !inst.needs_config_fix) return false;
      if (roleFilter !== "all" && inst.plugin_role !== roleFilter) return false;
      if (
        q &&
        !inst.identifier.toLowerCase().includes(q) &&
        !inst.plugin_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [instancesQuery.data, search, roleFilter, onlyNeedsFix]);

  const handleToggleNeedsFix = (checked: boolean) => {
    setOnlyNeedsFix(checked);
    const next = new URLSearchParams(searchParams);
    if (checked) next.set("needsFix", "1");
    else next.delete("needsFix");
    setSearchParams(next, { replace: true });
  };

  const handleDelete = async () => {
    if (!deletingInstance) return;
    try {
      await deleteInstance.mutateAsync(deletingInstance.id);
      toast.success(t("instances.deleted"));
      setDeletingInstance(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("instances.title")}
        description={t("instances.subtitle")}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("instances.createInstance")}
          </Button>
        }
      />

      {needsFixCount > 0 && (
        <Alert variant="warning" className="items-center justify-between flex-wrap">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <span className="text-sm font-medium">
              {t("instances.needsFixBanner", { count: needsFixCount })}
            </span>
          </div>
          {!onlyNeedsFix && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleToggleNeedsFix(true)}
            >
              {t("instances.filterNeedsFix")}
            </Button>
          )}
        </Alert>
      )}

      {/* Filter bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("instances.searchPlaceholder")}
            className="pl-9"
          />
        </div>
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
        <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none pl-1">
          <Switch
            checked={onlyNeedsFix}
            onCheckedChange={handleToggleNeedsFix}
          />
          {t("instances.filterNeedsFix")}
        </label>
      </div>

      <Card>
        {instancesQuery.isLoading ? (
          <LoadingState />
        ) : instancesQuery.isError ? (
          <ErrorState error={instancesQuery.error} onRetry={() => void instancesQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Boxes className="h-5 w-5" />}
            title={
              instancesQuery.data?.length
                ? t("common.noResults")
                : t("instances.emptyTitle")
            }
            description={
              instancesQuery.data?.length ? undefined : t("instances.emptyDesc")
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("instances.colInstance")}</TableHead>
                <TableHead>{t("instances.colPlugin")}</TableHead>
                <TableHead>{t("instances.colConfigStatus")}</TableHead>
                <TableHead>{t("instances.colUpdated")}</TableHead>
                <TableHead className="text-right">
                  {t("instances.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((inst) => (
                <TableRow
                  key={inst.id}
                  className={cn(
                    inst.needs_config_fix && "bg-warning/8 hover:bg-warning/12",
                  )}
                >
                  <TableCell>
                    <div className="space-y-0.5">
                      <div className="font-medium text-sm">{inst.identifier}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {inst.id}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{inst.plugin_name}</span>
                      <RoleBadge role={inst.plugin_role} />
                      {!inst.registered && (
                        <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                          {t("plugins.unregisteredBadge")}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {inst.needs_config_fix ? (
                      <div className="space-y-1">
                        <Badge variant="warning">
                          <AlertTriangle className="h-3 w-3" />
                          {t("instances.needsFixBadge")}
                        </Badge>
                        {inst.config_errors.map((err, i) => (
                          <div
                            key={i}
                            className="text-[11px] text-destructive font-mono"
                          >
                            {err}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" />
                        {t("instances.okBadge")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {formatDateTime(
                      inst.updated_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {inst.has_ui && inst.ui_url && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title={t("instances.pluginUi")}
                          aria-label={t("instances.pluginUi")}
                          onClick={
                            isMockMode()
                              ? () =>
                                  toast.info(
                                    t("plugins.uiMockHint", {
                                      url: inst.ui_url,
                                    }),
                                  )
                              : undefined
                          }
                          asChild={!isMockMode()}
                        >
                          {isMockMode() ? (
                            <ExternalLink className="h-4 w-4" />
                          ) : (
                            <a
                              href={inst.ui_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="h-4 w-4" />
                            </a>
                          )}
                        </Button>
                      )}
                      <Button
                        variant={inst.needs_config_fix ? "warning" : "outline"}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={!inst.registered}
                        title={
                          inst.registered
                            ? t("instances.editConfig")
                            : t("plugins.unregisteredConfigDisabled")
                        }
                        onClick={() => inst.registered && setEditingInstance(inst)}
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        {t("instances.editConfig")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("common.delete")}
                        onClick={() => setDeletingInstance(inst)}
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

      <CreateInstanceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        plugins={pluginsQuery.data ?? []}
      />

      <InstanceConfigDialog
        instance={editingInstance}
        plugin={editingInstance ? pluginMap[editingInstance.plugin_name] : undefined}
        onClose={() => setEditingInstance(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingInstance)}
        onOpenChange={(open) => !open && setDeletingInstance(null)}
        title={t("instances.deleteConfirmTitle", {
          name: deletingInstance
            ? `${deletingInstance.plugin_name} / ${deletingInstance.identifier}`
            : "",
        })}
        description={t("instances.deleteConfirmDesc")}
        confirmLabel={t("common.delete")}
        loading={deleteInstance.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}

function CreateInstanceDialog({
  open,
  onOpenChange,
  plugins,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plugins: PluginInfo[];
}) {
  const { t } = useTranslation();
  const createInst = useCreateInstanceMutation();

  const schema = z.object({
    plugin_name: z.string().min(1, t("instances.pluginRequired")),
    identifier: z
      .string()
      .trim()
      .min(1, t("instances.identifierRequired"))
      .refine((v) => !/[\s.]/.test(v), t("instances.identifierInvalid")),
  });

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { plugin_name: "", identifier: "" },
  });

  useEffect(() => {
    if (open) form.reset({ plugin_name: "", identifier: "" });
  }, [open, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await createInst.mutateAsync(values);
      toast.success(t("instances.created"));
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"));
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("instances.createTitle")}</DialogTitle>
          <DialogDescription>{t("instances.createDesc")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("instances.selectPlugin")}</Label>
            <Select
              value={form.watch("plugin_name")}
              onValueChange={(v) =>
                form.setValue("plugin_name", v, { shouldValidate: true })
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t("instances.selectPluginPlaceholder")}
                />
              </SelectTrigger>
              <SelectContent>
                {plugins.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    <span className="font-mono text-xs">{p.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.formState.errors.plugin_name && (
              <p className="text-xs text-destructive">
                {form.formState.errors.plugin_name.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="inst-identifier">
              {t("instances.identifierLabel")}
            </Label>
            <Input
              id="inst-identifier"
              placeholder={t("instances.identifierPlaceholder")}
              {...form.register("identifier")}
            />
            {form.formState.errors.identifier && (
              <p className="text-xs text-destructive">
                {form.formState.errors.identifier.message}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={createInst.isPending}>
              {t("common.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InstanceConfigDialog({
  instance,
  plugin,
  onClose,
}: {
  instance: PluginInstance | null;
  plugin?: PluginInfo;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const cfgQuery = useInstanceConfigQuery(
    instance && instance.registered ? instance.id : null,
  );
  const saveCfg = useSaveInstanceConfigMutation();
  const [draft, setDraft] = useState<unknown>({});

  useEffect(() => {
    if (cfgQuery.data) {
      setDraft(cfgQuery.data.data);
    }
  }, [cfgQuery.data]);

  const handleSave = async () => {
    if (!instance) return;
    try {
      const res = await saveCfg.mutateAsync({
        instanceId: instance.id,
        payload: (draft as Record<string, unknown>) ?? {},
      });
      if (res.instance.needs_config_fix) {
        toast.warning(res.instance.config_errors.join("; "));
      } else {
        toast.success(t("instances.configFixed"));
        onClose();
      }
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={Boolean(instance)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">
            {t("instances.configTitle", {
              plugin: instance?.plugin_name ?? "",
              identifier: instance?.identifier ?? "",
            })}
          </DialogTitle>
          <DialogDescription>{t("instances.configDesc")}</DialogDescription>
        </DialogHeader>

        {instance?.needs_config_fix && instance.config_errors.length > 0 && (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <div className="space-y-1 text-xs">
              <div className="font-medium">
                {t("instances.configErrorsTitle")}
              </div>
              <ul className="list-disc pl-4 font-mono">
                {instance.config_errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          </Alert>
        )}

        {cfgQuery.isLoading ? (
          <LoadingState className="py-8" />
        ) : cfgQuery.isError ? (
          <ErrorState error={cfgQuery.error} onRetry={() => void cfgQuery.refetch()} />
        ) : plugin && plugin.instance_config_schema ? (
          <div className="py-2">
            <JsonSchemaForm
              schema={plugin.instance_config_schema}
              value={draft}
              onChange={setDraft}
              setSecretPaths={cfgQuery.data?.set_secret_paths ?? []}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground py-6 text-center">
            {t("plugins.unregisteredConfigDisabled")}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={saveCfg.isPending || cfgQuery.isLoading}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
