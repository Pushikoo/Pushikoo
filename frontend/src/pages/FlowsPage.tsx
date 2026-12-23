import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  GitBranch,
  History,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useCreateFlowMutation,
  useCronsQuery,
  useDeleteFlowMutation,
  useExecuteFlowMutation,
  useFlowRunsQuery,
  useFlowsQuery,
  useInstancesQuery,
  useUpdateFlowMutation,
} from "@/api/hooks";
import type {
  Flow,
  FlowRun,
  ImageDownloadMode,
  PluginInstance,
} from "@/api/types";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { RoleBadge, RoleIcon } from "@/components/common/StatusBadges";
import { PipelineEditor } from "@/components/pipeline/PipelineEditor";
import { validatePipelineOrder } from "@/components/pipeline/pipelineValidation";
import { formatInstanceLabel } from "@/lib/pluginName";
import { toastError } from "@/lib/toastError";
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  getIntlLocale,
} from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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

function runDotColor(status: FlowRun["status"]): string {
  if (status === "completed") return "bg-success";
  if (status === "failed") return "bg-destructive";
  if (status === "uncertain") return "bg-warning";
  if (status === "running") return "bg-info";
  return "bg-muted-foreground";
}

export function FlowsPage() {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);
  const [searchParams, setSearchParams] = useSearchParams();
  const flowsQuery = useFlowsQuery();
  const instancesQuery = useInstancesQuery();
  const cronsQuery = useCronsQuery();
  const recentRunsQuery = useFlowRunsQuery({ limit: 100, offset: 0 });
  const deleteFlow = useDeleteFlowMutation();

  const [editingFlow, setEditingFlow] = useState<Flow | "new" | null>(null);
  const [executingFlow, setExecutingFlow] = useState<Flow | null>(null);
  const [deletingFlow, setDeletingFlow] = useState<Flow | null>(null);

  // Support deep linking from CommandPalette: /flows?edit=<flowId>
  useEffect(() => {
    const editId = searchParams.get("edit");
    if (!editId || !flowsQuery.data) return;
    const found = flowsQuery.data.find((f) => f.id === editId);
    if (found) {
      setEditingFlow(found);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("edit");
          return next;
        },
        { replace: true },
      );
    }
  }, [searchParams, flowsQuery.data, setSearchParams]);

  const instanceMap = useMemo(() => {
    const map: Record<string, PluginInstance> = {};
    for (const i of instancesQuery.data ?? []) map[i.id] = i;
    return map;
  }, [instancesQuery.data]);

  const cronCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of cronsQuery.data ?? []) {
      map[c.flow_id] = (map[c.flow_id] ?? 0) + 1;
    }
    return map;
  }, [cronsQuery.data]);

  const latestRunMap = useMemo(() => {
    const map: Record<string, FlowRun> = {};
    for (const run of recentRunsQuery.data?.items ?? []) {
      if (!run.flow_id) continue;
      const existing = map[run.flow_id];
      const runTime = run.started_at ?? "";
      const existingTime = existing?.started_at ?? "";
      if (!existing || runTime > existingTime) {
        map[run.flow_id] = run;
      }
    }
    return map;
  }, [recentRunsQuery.data]);

  const handleDelete = async () => {
    if (!deletingFlow) return;
    try {
      await deleteFlow.mutateAsync(deletingFlow.id);
      toast.add({ title: t("flows.deleted"), type: "success" });
      setDeletingFlow(null);
    } catch (err) {
      toastError(err, "common.deleteFailed", t);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("flows.title")}
        actions={
          <Button size="sm" onClick={() => setEditingFlow("new")}>
            <Plus data-icon="inline-start" />
            {t("flows.createFlow")}
          </Button>
        }
      />

      <Card className="gap-0 py-0">
        {flowsQuery.isLoading || instancesQuery.isLoading ? (
          <TableSkeleton rows={4} cols={5} />
        ) : flowsQuery.isError ? (
          <ErrorState
            error={flowsQuery.error}
            onRetry={() => void flowsQuery.refetch()}
          />
        ) : (flowsQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<GitBranch />}
            title={t("flows.emptyTitle")}
            description={t("flows.emptyDesc")}
            action={
              <Button size="sm" onClick={() => setEditingFlow("new")}>
                <Plus data-icon="inline-start" />
                {t("flows.createFlow")}
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("flows.colName")}</TableHead>
                <TableHead>{t("flows.colPipeline")}</TableHead>
                <TableHead>{t("flows.colLastRun")}</TableHead>
                <TableHead className="text-right">
                  {t("flows.colCrons")}
                </TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("flows.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(flowsQuery.data ?? []).map((flow) => {
                const lastRun = latestRunMap[flow.id];
                const cronCount = cronCountMap[flow.id] ?? 0;
                return (
                  <TableRow key={flow.id}>
                    <TableCell className="pl-4">
                      <div className="flex min-w-36 flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium">{flow.name}</span>
                        {flow.image_mode === "strict" && (
                          <Badge variant="warning">
                            {t("flows.imageModeStrict")}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap items-center gap-y-2 py-0.5">
                        {flow.nodes.map((nodeId, idx) => {
                          const inst = instanceMap[nodeId];
                          const label = inst
                            ? formatInstanceLabel(
                                inst.plugin_name,
                                inst.identifier,
                              )
                            : nodeId;
                          const chipEl = (
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/35 px-2 py-1 text-xs text-foreground [&>svg]:size-3 [&>svg]:text-muted-foreground">
                              {inst && <RoleIcon role={inst.plugin_role} />}
                              <span>{label}</span>
                            </span>
                          );
                          return (
                            <span
                              key={`${nodeId}-${idx}`}
                              className="inline-flex items-center"
                            >
                              {idx > 0 && (
                                <ChevronRight
                                  className="mx-1 size-3.5 shrink-0 text-muted-foreground/60"
                                  aria-hidden="true"
                                />
                              )}
                              {inst ? (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className="inline-flex cursor-default" />
                                    }
                                  >
                                    {chipEl}
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {inst.plugin_name}
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                chipEl
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {lastRun ? (
                        <Link
                          to={`/executions?run=${encodeURIComponent(lastRun.id)}`}
                          className="inline-flex items-center gap-1.5 hover:text-foreground hover:underline"
                          title={t(`executions.runStatus.${lastRun.status}`)}
                        >
                          <span
                            className={cn(
                              "inline-block size-2 shrink-0 rounded-full",
                              runDotColor(lastRun.status),
                            )}
                            aria-hidden="true"
                          />
                          <span
                            title={formatDateTime(lastRun.started_at, locale)}
                          >
                            {formatRelativeTime(lastRun.started_at, locale)}
                          </span>
                        </Link>
                      ) : (
                        <span>{t("flows.neverRun")}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <Link
                        to={`/crons?flow=${encodeURIComponent(flow.id)}`}
                        className="text-muted-foreground hover:text-foreground hover:underline"
                      >
                        {cronCount}
                      </Link>
                    </TableCell>
                    <TableCell className="sticky right-0 bg-card pr-4">
                      <div className="flex items-center justify-end gap-0.5">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("flows.runNow")}
                                onClick={() => setExecutingFlow(flow)}
                              />
                            }
                          >
                            <Play />
                          </TooltipTrigger>
                          <TooltipContent>{t("flows.runNow")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("flows.editFlow")}
                                onClick={() => setEditingFlow(flow)}
                              />
                            }
                          >
                            <Pencil />
                          </TooltipTrigger>
                          <TooltipContent>{t("flows.editFlow")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                nativeButton={false}
                                aria-label={t("flows.viewExecutions")}
                                render={
                                  <Link to={`/executions?flow=${flow.id}`} />
                                }
                              />
                            }
                          >
                            <History />
                          </TooltipTrigger>
                          <TooltipContent>
                            {t("flows.viewExecutions")}
                          </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("common.delete")}
                                onClick={() => setDeletingFlow(flow)}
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
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <FlowEditorDialog
        flow={editingFlow}
        instances={instancesQuery.data ?? []}
        instanceMap={instanceMap}
        onClose={() => setEditingFlow(null)}
      />

      <ExecuteFlowDialog
        flow={executingFlow}
        instanceMap={instanceMap}
        onClose={() => setExecutingFlow(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingFlow)}
        onOpenChange={(open) => !open && setDeletingFlow(null)}
        variant="destructive"
        title={t("flows.deleteConfirmTitle", { name: deletingFlow?.name ?? "" })}
        description={t("flows.deleteConfirmDesc")}
        confirmLabel={t("common.delete")}
        loading={deleteFlow.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}

function FlowEditorDialog({
  flow,
  instances,
  instanceMap,
  onClose,
}: {
  flow: Flow | "new" | null;
  instances: PluginInstance[];
  instanceMap: Record<string, PluginInstance>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const createFlow = useCreateFlowMutation();
  const updateFlow = useUpdateFlowMutation();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState("");
  const [nodes, setNodes] = useState<string[]>([]);
  const [imageMode, setImageMode] = useState<ImageDownloadMode>("degrade");
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const initialRef = useRef<{
    name: string;
    nodes: string[];
    imageMode: ImageDownloadMode;
  }>({ name: "", nodes: [], imageMode: "degrade" });

  useEffect(() => {
    setHasSubmitted(false);
    setConfirmDiscard(false);
    if (flow === "new") {
      setName("");
      setNodes([]);
      setImageMode("degrade");
      initialRef.current = { name: "", nodes: [], imageMode: "degrade" };
    } else if (flow) {
      setName(flow.name);
      setNodes([...flow.nodes]);
      setImageMode(flow.image_mode);
      initialRef.current = {
        name: flow.name,
        nodes: [...flow.nodes],
        imageMode: flow.image_mode,
      };
    }
  }, [flow]);

  const isDirty =
    flow !== null &&
    (name !== initialRef.current.name ||
      imageMode !== initialRef.current.imageMode ||
      nodes.length !== initialRef.current.nodes.length ||
      nodes.some((n, i) => n !== initialRef.current.nodes[i]));

  const imageModeItems = [
    { value: "degrade", label: t("flows.imageModeDegrade") },
    { value: "strict", label: t("flows.imageModeStrict") },
  ];

  const validation = validatePipelineOrder(nodes, instanceMap);
  const nameMissing = name.trim().length === 0;
  const showNameError = hasSubmitted && nameMissing;
  const saving = createFlow.isPending || updateFlow.isPending;

  const requestClose = () => {
    if (isDirty) setConfirmDiscard(true);
    else onClose();
  };

  const handleSave = async () => {
    setHasSubmitted(true);
    if (nameMissing) {
      nameInputRef.current?.focus();
      return;
    }
    if (!validation.valid) {
      return;
    }
    try {
      if (flow === "new") {
        await createFlow.mutateAsync({
          name: name.trim(),
          nodes,
          image_mode: imageMode,
        });
        toast.add({ title: t("flows.created"), type: "success" });
      } else if (flow) {
        await updateFlow.mutateAsync({
          flowId: flow.id,
          input: { name: name.trim(), nodes, image_mode: imageMode },
        });
        toast.add({ title: t("flows.updated"), type: "success" });
      }
      onClose();
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  return (
    <>
      <Dialog
        open={Boolean(flow)}
        onOpenChange={(open) => !open && requestClose()}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {flow === "new" ? t("flows.createFlow") : t("flows.editFlow")}
            </DialogTitle>
            <DialogDescription>{t("flows.baselineHint")}</DialogDescription>
          </DialogHeader>

          <ScrollArea className="-mx-4 -mb-4 max-h-[68vh] border-t border-border/60 bg-background/40">
            <div className="flex flex-col gap-5 px-5 py-4">
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={showNameError || undefined}>
                  <FieldLabel htmlFor="flow-name">
                    {t("flows.flowName")}
                  </FieldLabel>
                  <Input
                    ref={nameInputRef}
                    id="flow-name"
                    value={name}
                    aria-invalid={showNameError || undefined}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("flows.flowNamePlaceholder")}
                  />
                  {showNameError && (
                    <FieldError>{t("flows.flowNameRequired")}</FieldError>
                  )}
                </Field>

                <Field>
                  <FieldLabel>{t("flows.imageMode")}</FieldLabel>
                  <Select
                    items={imageModeItems}
                    value={imageMode}
                    onValueChange={(v) =>
                      v && setImageMode(v as ImageDownloadMode)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {imageModeItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    {imageMode === "strict"
                      ? t("flows.imageModeStrictDesc")
                      : t("flows.imageModeDegradeDesc")}
                  </FieldDescription>
                </Field>
              </FieldGroup>

              <PipelineEditor
                value={nodes}
                onChange={setNodes}
                instances={instances}
                hideValidSummary={nameMissing}
              />
            </div>
          </ScrollArea>

          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              {saving && <Spinner data-icon="inline-start" />}
              {t("common.save")}
            </Button>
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
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}

export function ExecuteFlowDialog({
  flow,
  instanceMap,
  onClose,
}: {
  flow: Flow | null;
  instanceMap: Record<string, PluginInstance>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const executeFlow = useExecuteFlowMutation();
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (flow) setSelected([...flow.nodes]);
  }, [flow]);

  const orderedSelected = useMemo(
    () => (flow ? flow.nodes.filter((id) => selected.includes(id)) : []),
    [flow, selected],
  );

  const subsetValidation = useMemo(
    () => validatePipelineOrder(orderedSelected, instanceMap),
    [orderedSelected, instanceMap],
  );

  const toggle = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const statusMessage = !subsetValidation.valid
    ? subsetValidation.code === "empty"
      ? t("flows.executeSubsetEmpty")
      : subsetValidation.code === "missingGetter"
        ? t("flows.executeSubsetMissingGetter")
        : subsetValidation.code === "firstNodeNotGetter"
          ? t("flows.executeSubsetFirstNotGetter")
          : subsetValidation.code === "missingPusher"
            ? t("flows.executeSubsetMissingPusher")
            : t("flows.validation.unknownInstance", {
                id: subsetValidation.unknownId,
              })
    : subsetValidation.warning === "trailingNodesAfterPusher"
      ? t("flows.trailingNodesWarning", {
          count: subsetValidation.trailingCount,
        })
      : t("flows.executeSubsetValid", {
          getters: subsetValidation.counts.getter,
          processers: subsetValidation.counts.processer,
          pushers: subsetValidation.counts.pusher,
        });

  const handleRun = async () => {
    if (!flow) return;
    if (!subsetValidation.valid) {
      toast.add({ title: statusMessage, type: "error" });
      return;
    }
    try {
      await executeFlow.mutateAsync({
        flowId: flow.id,
        includeNodes: orderedSelected,
      });
      toast.add({ title: t("flows.executeStarted"), type: "success" });
      onClose();
    } catch (err) {
      toastError(err, "common.actionFailed", t);
    }
  };

  return (
    <Dialog open={Boolean(flow)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("flows.executeTitle", { name: flow?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("flows.executeDesc")}</DialogDescription>
        </DialogHeader>

        {flow && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setSelected([...flow.nodes])}
              >
                {t("common.selectAll")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setSelected([])}
              >
                {t("common.selectNone")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setSelected(
                    flow.nodes.filter((id) => !selected.includes(id)),
                  )
                }
              >
                {t("common.invertSelection")}
              </Button>
            </div>

            <ScrollArea className="max-h-60 rounded-lg border">
              <div className="flex flex-col divide-y">
                {flow.nodes.map((nodeId) => {
                  const inst = instanceMap[nodeId];
                  return (
                    <label
                      key={nodeId}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selected.includes(nodeId)}
                        onCheckedChange={() => toggle(nodeId)}
                      />
                      <span className="min-w-0 flex-1 truncate text-xs">
                        {inst
                          ? formatInstanceLabel(
                              inst.plugin_name,
                              inst.identifier,
                            )
                          : nodeId}
                      </span>
                      {inst && <RoleBadge role={inst.plugin_role} />}
                    </label>
                  );
                })}
              </div>
            </ScrollArea>

            <Alert
              variant={
                !subsetValidation.valid
                  ? "destructive"
                  : subsetValidation.warning
                    ? "warning"
                    : "default"
              }
              className={cn(
                "py-2",
                subsetValidation.valid &&
                  !subsetValidation.warning &&
                  "border-success/35 bg-success/10",
              )}
              role="status"
            >
              {subsetValidation.valid ? (
                <CheckCircle2
                  className={subsetValidation.warning ? undefined : "text-success"}
                />
              ) : (
                <AlertCircle />
              )}
              <AlertDescription
                className={
                  subsetValidation.valid && !subsetValidation.warning
                    ? "text-foreground"
                    : undefined
                }
              >
                {statusMessage}
              </AlertDescription>
            </Alert>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleRun()}
            disabled={!subsetValidation.valid || executeFlow.isPending}
          >
            {executeFlow.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Play data-icon="inline-start" />
            )}
            {t("flows.executeButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
