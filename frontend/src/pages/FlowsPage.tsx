import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Download,
  GitBranch,
  History,
  Pencil,
  Play,
  Plus,
  Send,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useCreateFlowMutation,
  useCronsQuery,
  useDeleteFlowMutation,
  useExecuteFlowMutation,
  useFlowsQuery,
  useInstancesQuery,
  useUpdateFlowMutation,
} from "@/api/hooks";
import type { Flow, ImageDownloadMode, PluginInstance } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { RoleBadge } from "@/components/common/StatusBadges";
import { PipelineEditor } from "@/components/pipeline/PipelineEditor";
import { validatePipelineOrder } from "@/components/pipeline/pipelineValidation";
import { cn } from "@/lib/utils";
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

function shortPluginName(pluginName: string): string {
  return pluginName
    .replace(/^pushikoo-(getter|processer|pusher)-/i, "")
    .replace(/^pushikoo-/i, "")
    .replace(/-(getter|processer|pusher)$/i, "");
}

function roleIcon(role?: PluginInstance["plugin_role"]) {
  if (role === "getter") return <Download />;
  if (role === "processer") return <SlidersHorizontal />;
  if (role === "pusher") return <Send />;
  return null;
}

export function FlowsPage() {
  const { t } = useTranslation();
  const flowsQuery = useFlowsQuery();
  const instancesQuery = useInstancesQuery();
  const cronsQuery = useCronsQuery();
  const deleteFlow = useDeleteFlowMutation();

  const [editingFlow, setEditingFlow] = useState<Flow | "new" | null>(null);
  const [executingFlow, setExecutingFlow] = useState<Flow | null>(null);
  const [deletingFlow, setDeletingFlow] = useState<Flow | null>(null);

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

  const handleDelete = async () => {
    if (!deletingFlow) return;
    try {
      await deleteFlow.mutateAsync(deletingFlow.id);
      toast.add({ title: t("flows.deleted"), type: "success" });
      setDeletingFlow(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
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
          <TableSkeleton rows={4} cols={4} />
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
                <TableHead className="text-right">{t("flows.colCrons")}</TableHead>
                <TableHead className="pr-4 text-right">
                  {t("flows.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(flowsQuery.data ?? []).map((flow) => (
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
                          ? `${shortPluginName(inst.plugin_name)} / ${inst.identifier}`
                          : nodeId;
                        const roleTone =
                          inst?.plugin_role === "getter"
                            ? "border-info/25 bg-info/8 text-info"
                            : inst?.plugin_role === "processer"
                              ? "border-border bg-secondary/80 text-secondary-foreground"
                              : "border-primary/25 bg-primary/8 text-primary";
                        const chipEl = (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11.5px] font-medium shadow-[0_1px_1px_0_rgb(15_23_42/0.03)] transition-colors [&>svg]:size-3",
                              roleTone,
                            )}
                          >
                            {roleIcon(inst?.plugin_role)}
                            <span className="text-foreground/90">{label}</span>
                          </span>
                        );
                        return (
                          <span
                            key={`${nodeId}-${idx}`}
                            className="inline-flex items-center"
                          >
                            {idx > 0 && (
                              <ChevronRight
                                className="mx-1 size-3.5 shrink-0 text-muted-foreground/55"
                                aria-hidden="true"
                              />
                            )}
                            {inst ? (
                              <Tooltip>
                                <TooltipTrigger
                                  render={<span className="inline-flex cursor-default" />}
                                >
                                  {chipEl}
                                </TooltipTrigger>
                                <TooltipContent>
                                  <span className="font-mono text-xs">
                                    {inst.plugin_name}
                                  </span>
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
                  <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                    {cronCountMap[flow.id] ?? 0}
                  </TableCell>
                  <TableCell className="pr-4">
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
                          <Play className="text-success" />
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
                              render={<Link to={`/executions?flow=${flow.id}`} />}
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
              ))}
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

  const [name, setName] = useState("");
  const [nodes, setNodes] = useState<string[]>([]);
  const [imageMode, setImageMode] = useState<ImageDownloadMode>("degrade");

  useEffect(() => {
    if (flow === "new") {
      setName("");
      setNodes([]);
      setImageMode("degrade");
    } else if (flow) {
      setName(flow.name);
      setNodes([...flow.nodes]);
      setImageMode(flow.image_mode);
    }
  }, [flow]);

  const imageModeItems = [
    { value: "degrade", label: t("flows.imageModeDegrade") },
    { value: "strict", label: t("flows.imageModeStrict") },
  ];

  const validation = validatePipelineOrder(nodes, instanceMap);
  const canSave = name.trim().length > 0 && validation.valid;
  const saving = createFlow.isPending || updateFlow.isPending;

  const handleSave = async () => {
    if (!canSave) return;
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
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <Dialog open={Boolean(flow)} onOpenChange={(open) => !open && onClose()}>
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
              <Field>
                <FieldLabel htmlFor="flow-name">{t("flows.flowName")}</FieldLabel>
                <Input
                  id="flow-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("flows.flowNamePlaceholder")}
                />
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
            />
          </div>
        </ScrollArea>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={!canSave || saving}
          >
            {saving && <Spinner data-icon="inline-start" />}
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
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
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">
                        {inst
                          ? `${inst.plugin_name} / ${inst.identifier}`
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
