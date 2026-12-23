import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertTriangle,
  Boxes,
  ExternalLink,
  Plus,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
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
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { RoleBadge } from "@/components/common/StatusBadges";
import {
  JsonSchemaForm,
  type JsonSchemaFormHandle,
} from "@/components/schema-form/JsonSchemaForm";
import { useConfigDraft } from "@/hooks/useConfigDraft";
import { useUrlState } from "@/hooks/useUrlState";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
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
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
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
import { cn, formatDateTime, getIntlLocale } from "@/lib/utils";

const ROLE_ORDER: PluginRole[] = ["getter", "processer", "pusher"];

function hasInstanceSchema(plugin?: PluginInfo): boolean {
  const schema = plugin?.instance_config_schema;
  if (!schema) return false;
  if (schema.properties && Object.keys(schema.properties).length === 0) {
    return false;
  }
  return true;
}

export function InstancesPage() {
  const { t, i18n } = useTranslation();
  const pluginsQuery = usePluginsQuery();
  const instancesQuery = useInstancesQuery();
  const deleteInstance = useDeleteInstanceMutation();

  const [search, setSearch] = useUrlState("q", "");
  const [roleFilter, setRoleFilter] = useUrlState("role", "all");
  const [needsFixParam, setNeedsFixParam] = useUrlState("needsFix", "");
  const onlyNeedsFix = needsFixParam === "1";

  const [createOpen, setCreateOpen] = useState(false);
  const [editingInstance, setEditingInstance] = useState<PluginInstance | null>(
    null,
  );
  const [deletingInstance, setDeletingInstance] =
    useState<PluginInstance | null>(null);

  const roleItems = [
    { value: "all", label: t("plugins.allRoles") },
    { value: "getter", label: t("roles.getter") },
    { value: "processer", label: t("roles.processer") },
    { value: "pusher", label: t("roles.pusher") },
  ];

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
      if (roleFilter !== "all" && inst.plugin_role !== (roleFilter as PluginRole)) {
        return false;
      }
      if (
        q &&
        !inst.identifier.toLowerCase().includes(q) &&
        !inst.plugin_name.toLowerCase().includes(q) &&
        !shortPluginName(inst.plugin_name).toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [instancesQuery.data, search, roleFilter, onlyNeedsFix]);

  const handleToggleNeedsFix = (checked: boolean) => {
    setNeedsFixParam(checked ? "1" : "");
  };

  const handleDelete = async () => {
    if (!deletingInstance) return;
    try {
      await deleteInstance.mutateAsync(deletingInstance.id);
      toast.add({ title: t("instances.deleted"), type: "success" });
      setDeletingInstance(null);
    } catch (err) {
      toastError(err, "common.deleteFailed", t);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("instances.title")}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus data-icon="inline-start" />
            {t("instances.createInstance")}
          </Button>
        }
      />

      {needsFixCount > 0 && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>
            {t("instances.needsFixBanner", { count: needsFixCount })}
          </AlertTitle>
          {!onlyNeedsFix && (
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleToggleNeedsFix(true)}
              >
                {t("instances.showNeedsFixOnly")}
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <InputGroup className="h-9 rounded-md bg-card sm:max-w-xs">
            <InputGroupAddon align="inline-start">
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("instances.searchPlaceholder")}
            />
          </InputGroup>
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
          <label className="flex cursor-pointer items-center gap-2 pl-1 text-xs text-muted-foreground transition-colors select-none hover:text-foreground">
            <Switch
              checked={onlyNeedsFix}
              onCheckedChange={handleToggleNeedsFix}
            />
            {t("instances.filterNeedsFix")}
          </label>
        </div>
        {(instancesQuery.data ?? []).length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {filtered.length} / {instancesQuery.data?.length ?? 0}
          </span>
        )}
      </div>

      <Card className="gap-0 py-0">
        {instancesQuery.isLoading ? (
          <TableSkeleton rows={5} cols={4} />
        ) : instancesQuery.isError ? (
          <ErrorState
            error={instancesQuery.error}
            onRetry={() => void instancesQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Boxes />}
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
                <TableHead className="pl-4">
                  {t("instances.colInstance")}
                </TableHead>
                <TableHead>{t("instances.colPlugin")}</TableHead>
                <TableHead>{t("instances.colUpdated")}</TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("instances.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((inst) => (
                <TableRow
                  key={inst.id}
                  className={cn(
                    inst.needs_config_fix && "border-l-2 border-l-warning",
                  )}
                >
                  <TableCell className="pl-4 whitespace-normal">
                    <div className="flex max-w-sm flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium">
                          {inst.identifier}
                        </span>
                        {inst.needs_config_fix && (
                          <Badge variant="warning">
                            <AlertTriangle />
                            {t("instances.needsFixBadge")}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-2xs text-muted-foreground">
                        {inst.id}
                      </span>
                      {inst.needs_config_fix &&
                        inst.config_errors.map((err, i) => (
                          <span key={i} className="text-2xs text-destructive">
                            {err}
                          </span>
                        ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <Tooltip>
                        <TooltipTrigger
                          render={<span className="text-xs font-medium" />}
                        >
                          {shortPluginName(inst.plugin_name)}
                        </TooltipTrigger>
                        <TooltipContent>{inst.plugin_name}</TooltipContent>
                      </Tooltip>
                      <RoleBadge role={inst.plugin_role} />
                      {!inst.registered && (
                        <Badge variant="warning">
                          {t("plugins.unregisteredBadge")}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(
                      inst.updated_at,
                      getIntlLocale(i18n.language),
                    )}
                  </TableCell>
                  <TableCell className="sticky right-0 bg-card pr-4">
                    <div className="flex items-center justify-end gap-1">
                      {inst.has_ui && inst.ui_url && (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              isMockMode() ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("instances.pluginUi")}
                                  onClick={() =>
                                    toast.add({
                                      title: t("plugins.uiMockHint", {
                                        url: inst.ui_url,
                                      }),
                                      type: "info",
                                    })
                                  }
                                />
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("instances.pluginUi")}
                                  nativeButton={false}
                                  render={
                                    <a
                                      href={inst.ui_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    />
                                  }
                                />
                              )
                            }
                          >
                            <ExternalLink />
                          </TooltipTrigger>
                          <TooltipContent>
                            {t("instances.pluginUi")}
                          </TooltipContent>
                        </Tooltip>
                      )}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className="inline-flex">
                              <Button
                                variant={
                                  inst.needs_config_fix ? "warning" : "ghost"
                                }
                                size="icon-sm"
                                disabled={!inst.registered}
                                aria-label={t("instances.editConfig")}
                                onClick={() =>
                                  inst.registered && setEditingInstance(inst)
                                }
                              >
                                <Settings2 />
                              </Button>
                            </span>
                          }
                        />
                        <TooltipContent>
                          {inst.registered
                            ? t("instances.editConfig")
                            : t("plugins.unregisteredConfigDisabled")}
                        </TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("common.delete")}
                              onClick={() => setDeletingInstance(inst)}
                            />
                          }
                        >
                          <Trash2 className="text-muted-foreground hover:text-destructive" />
                        </TooltipTrigger>
                        <TooltipContent>{t("common.delete")}</TooltipContent>
                      </Tooltip>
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
        plugin={
          editingInstance ? pluginMap[editingInstance.plugin_name] : undefined
        }
        onClose={() => setEditingInstance(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingInstance)}
        onOpenChange={(open) => !open && setDeletingInstance(null)}
        variant="destructive"
        title={t("instances.deleteConfirmTitle", {
          name: deletingInstance
            ? `${shortPluginName(deletingInstance.plugin_name)} · ${deletingInstance.identifier}`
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
  const [confirmDiscard, setConfirmDiscard] = useState(false);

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
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: { plugin_name: "", identifier: "" },
  });

  useEffect(() => {
    if (open) {
      form.reset({ plugin_name: "", identifier: "" });
      setConfirmDiscard(false);
    }
  }, [open, form]);

  const groupedPlugins = useMemo(
    () =>
      ROLE_ORDER.map((role) => ({
        role,
        items: plugins
          .filter((p) => p.role === role)
          .sort((a, b) => {
            if (a.registered !== b.registered) return a.registered ? -1 : 1;
            return a.name.localeCompare(b.name);
          }),
      })).filter((g) => g.items.length > 0),
    [plugins],
  );

  const pluginItems = plugins.map((p) => ({
    value: p.name,
    label: p.registered
      ? shortPluginName(p.name)
      : `${shortPluginName(p.name)} (${t("instances.unregisteredOption")})`,
  }));

  const requestClose = () => {
    if (form.formState.isDirty) {
      setConfirmDiscard(true);
    } else {
      onOpenChange(false);
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await createInst.mutateAsync(values);
      toast.add({ title: t("instances.created"), type: "success" });
      form.reset({ plugin_name: "", identifier: "" });
      onOpenChange(false);
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  });

  const pluginErr = form.formState.errors.plugin_name;
  const idErr = form.formState.errors.identifier;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("instances.createTitle")}</DialogTitle>
            <DialogDescription>{t("instances.createDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
            <FieldGroup className="gap-4">
              <Field data-invalid={Boolean(pluginErr) || undefined}>
                <FieldLabel>{t("instances.selectPlugin")}</FieldLabel>
                <Select
                  items={pluginItems}
                  value={form.watch("plugin_name") || null}
                  onValueChange={(v) =>
                    form.setValue("plugin_name", v ?? "", {
                      shouldDirty: true,
                      shouldValidate: form.formState.isSubmitted,
                    })
                  }
                >
                  <SelectTrigger aria-invalid={Boolean(pluginErr) || undefined}>
                    <SelectValue
                      placeholder={t("instances.selectPluginPlaceholder")}
                    />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {groupedPlugins.map((group) => (
                      <SelectGroup key={group.role}>
                        <SelectLabel>{t(`roles.${group.role}`)}</SelectLabel>
                        {group.items.map((p) => (
                          <SelectItem
                            key={p.name}
                            value={p.name}
                            className={cn(
                              !p.registered && "text-muted-foreground",
                            )}
                          >
                            <span className="flex items-center gap-2">
                              <span>{shortPluginName(p.name)}</span>
                              {!p.registered && (
                                <span className="text-2xs text-muted-foreground">
                                  ({t("instances.unregisteredOption")})
                                </span>
                              )}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                {pluginErr && <FieldError>{pluginErr.message}</FieldError>}
              </Field>

              <Field data-invalid={Boolean(idErr) || undefined}>
                <FieldLabel htmlFor="inst-identifier">
                  {t("instances.identifierLabel")}
                </FieldLabel>
                <Input
                  id="inst-identifier"
                  aria-invalid={Boolean(idErr) || undefined}
                  placeholder={t("instances.identifierPlaceholder")}
                  {...form.register("identifier")}
                />
                {idErr && <FieldError>{idErr.message}</FieldError>}
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={createInst.isPending}>
                {createInst.isPending && <Spinner data-icon="inline-start" />}
                {t("common.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={(next) => !next && setConfirmDiscard(false)}
        title={t("common.discardChangesTitle")}
        description={t("common.discardChangesDesc")}
        confirmLabel={t("common.discard")}
        cancelLabel={t("common.keepEditing")}
        variant="destructive"
        onConfirm={() => {
          setConfirmDiscard(false);
          onOpenChange(false);
        }}
      />
    </>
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
  const formRef = useRef<JsonSchemaFormHandle>(null);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [errorCount, setErrorCount] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const cfgQuery = useInstanceConfigQuery(
    instance && instance.registered ? instance.id : null,
  );
  const saveCfg = useSaveInstanceConfigMutation();
  const { draft, setDraft, formKey, isReady, isDirty } = useConfigDraft(
    instance ? instance.id : null,
    cfgQuery.data?.data,
  );

  const isRegistered = Boolean(instance?.registered);
  const schemaExists = hasInstanceSchema(plugin);

  const closeClean = () => {
    setHasSubmitted(false);
    setErrorCount(0);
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
    if (!instance || !schemaExists) return;
    setHasSubmitted(true);
    if (formRef.current) {
      const count = formRef.current.validate();
      setErrorCount(count);
      if (count > 0) {
        toast.add({
          title: t("instances.validationErrorsCount", { count }),
          type: "error",
        });
        return;
      }
    }
    try {
      const res = await saveCfg.mutateAsync({
        instanceId: instance.id,
        payload: (draft as Record<string, unknown>) ?? {},
      });
      if (res.instance.needs_config_fix) {
        toast.add({
          title: t("instances.validationErrorsCount", {
            count: res.instance.config_errors.length || 1,
          }),
          description: res.instance.config_errors.join("; "),
          type: "warning",
        });
      } else {
        toast.add({ title: t("instances.configFixed"), type: "success" });
        closeClean();
      }
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  return (
    <>
      <Dialog
        open={Boolean(instance)}
        onOpenChange={(open) => !open && requestClose()}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-base">
              {t("instances.configTitle", {
                plugin: instance ? shortPluginName(instance.plugin_name) : "",
                identifier: instance?.identifier ?? "",
              })}
            </DialogTitle>
            {schemaExists && (
              <DialogDescription>{t("instances.configDesc")}</DialogDescription>
            )}
          </DialogHeader>

          {instance?.needs_config_fix && instance.config_errors.length > 0 && (
            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle>{t("instances.configErrorsTitle")}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4 text-xs">
                  {instance.config_errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {cfgQuery.isLoading ||
          (isRegistered && schemaExists && !cfgQuery.isError && !isReady) ? (
            <LoadingState className="py-8" />
          ) : cfgQuery.isError ? (
            <ErrorState
              error={cfgQuery.error}
              onRetry={() => void cfgQuery.refetch()}
            />
          ) : !isRegistered ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("plugins.unregisteredConfigDisabled")}
            </p>
          ) : plugin && schemaExists && plugin.instance_config_schema && formKey ? (
            <ScrollArea className="-mx-4 -mb-4 max-h-[64vh] border-t border-border/60 bg-background/40">
              <div className="px-5 py-4">
                <JsonSchemaForm
                  ref={formRef}
                  key={formKey}
                  schema={plugin.instance_config_schema}
                  value={draft}
                  onChange={setDraft}
                  setSecretPaths={cfgQuery.data?.set_secret_paths ?? []}
                  onErrorCountChange={setErrorCount}
                  liveValidate={hasSubmitted}
                />
              </div>
            </ScrollArea>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("instances.noConfigFields")}
            </p>
          )}

          <DialogFooter className="items-center">
            {hasSubmitted && errorCount > 0 && (
              <span className="mr-auto text-xs font-medium text-destructive tabular-nums">
                {t("instances.validationErrorsCount", { count: errorCount })}
              </span>
            )}
            <Button variant="outline" onClick={closeClean}>
              {t("common.cancel")}
            </Button>
            {isRegistered && schemaExists && (
              <Button
                onClick={() => void handleSave()}
                disabled={saveCfg.isPending || cfgQuery.isLoading}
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
