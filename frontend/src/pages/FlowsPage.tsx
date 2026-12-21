import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  History,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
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
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { RoleBadge } from "@/components/common/StatusBadges";
import { PipelineEditor } from "@/components/pipeline/PipelineEditor";
import { validatePipelineOrder } from "@/components/pipeline/pipelineValidation";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
      toast.success(t("flows.deleted"));
      setDeletingFlow(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("flows.title")}
        description={t("flows.subtitle")}
        actions={
          <Button size="sm" onClick={() => setEditingFlow("new")}>
            <Plus className="h-4 w-4" />
            {t("flows.createFlow")}
          </Button>
        }
      />

      <Card>
        {flowsQuery.isLoading || instancesQuery.isLoading ? (
          <LoadingState />
        ) : flowsQuery.isError ? (
          <ErrorState error={flowsQuery.error} onRetry={() => void flowsQuery.refetch()} />
        ) : (flowsQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<GitBranch className="h-5 w-5" />}
            title={t("flows.emptyTitle")}
            description={t("flows.emptyDesc")}
            action={
              <Button size="sm" onClick={() => setEditingFlow("new")}>
                <Plus className="h-4 w-4" />
                {t("flows.createFlow")}
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("flows.colName")}</TableHead>
                <TableHead>{t("flows.colPipeline")}</TableHead>
                <TableHead>{t("flows.colImageMode")}</TableHead>
                <TableHead>{t("flows.colCrons")}</TableHead>
                <TableHead className="text-right">
                  {t("flows.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(flowsQuery.data ?? []).map((flow) => (
                <TableRow key={flow.id}>
                  <TableCell>
                    <div className="space-y-0.5 min-w-[160px]">
                      <div className="font-medium text-sm">{flow.name}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {flow.id}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5 py-1">
                      {flow.nodes.map((nodeId, idx) => {
                        const inst = instanceMap[nodeId];
                        return (
                          <span
                            key={`${nodeId}-${idx}`}
                            className="inline-flex items-center gap-1.5"
                          >
                            <Badge
                              variant={
                                inst?.plugin_role === "getter"
                                  ? "info"
                                  : inst?.plugin_role === "processer"
                                    ? "secondary"
                                    : "default"
                              }
                              className="font-mono text-[11px]"
                            >
                              {inst ? inst.identifier : nodeId}
                            </Badge>
                            {idx < flow.nodes.length - 1 && (
                              <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        flow.image_mode === "strict" ? "warning" : "muted"
                      }
                    >
                      {flow.image_mode === "strict"
                        ? t("flows.imageModeStrict")
                        : t("flows.imageModeDegrade")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {t("flows.cronCount", {
                      count: cronCountMap[flow.id] ?? 0,
                    })}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={t("flows.runNow")}
                        aria-label={t("flows.runNow")}
                        onClick={() => setExecutingFlow(flow)}
                      >
                        <Play className="h-4 w-4 text-success" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={t("flows.editFlow")}
                        aria-label={t("flows.editFlow")}
                        onClick={() => setEditingFlow(flow)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        asChild
                        variant="ghost"
                        size="icon-sm"
                        title={t("flows.viewExecutions")}
                        aria-label={t("flows.viewExecutions")}
                      >
                        <Link to={`/executions?flow=${flow.id}`}>
                          <History className="h-4 w-4" />
                        </Link>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("common.delete")}
                        onClick={() => setDeletingFlow(flow)}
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

  const validation = validatePipelineOrder(nodes, instanceMap);
  const canSave = name.trim().length > 0 && validation.valid;

  const handleSave = async () => {
    if (!canSave) return;
    try {
      if (flow === "new") {
        await createFlow.mutateAsync({
          name: name.trim(),
          nodes,
          image_mode: imageMode,
        });
        toast.success(t("flows.created"));
      } else if (flow) {
        await updateFlow.mutateAsync({
          flowId: flow.id,
          input: { name: name.trim(), nodes, image_mode: imageMode },
        });
        toast.success(t("flows.updated"));
      }
      onClose();
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={Boolean(flow)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {flow === "new" ? t("flows.createFlow") : t("flows.editFlow")}
          </DialogTitle>
          <DialogDescription>{t("flows.baselineHint")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="flow-name">{t("flows.flowName")}</Label>
              <Input
                id="flow-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("flows.flowNamePlaceholder")}
              />
            </div>

            <div className="space-y-1.5">
              <Label>{t("flows.imageMode")}</Label>
              <Select
                value={imageMode}
                onValueChange={(v) => setImageMode(v as ImageDownloadMode)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="degrade">
                    {t("flows.imageModeDegrade")}
                  </SelectItem>
                  <SelectItem value="strict">
                    {t("flows.imageModeStrict")}
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {imageMode === "strict"
                  ? t("flows.imageModeStrictDesc")
                  : t("flows.imageModeDegradeDesc")}
              </p>
            </div>
          </div>

          <PipelineEditor
            value={nodes}
            onChange={setNodes}
            instances={instances}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={!canSave || createFlow.isPending || updateFlow.isPending}
          >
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

  const statusMessage = subsetValidation.valid
    ? t("flows.executeSubsetValid", {
        getters: subsetValidation.counts.getter,
        processers: subsetValidation.counts.processer,
        pushers: subsetValidation.counts.pusher,
      })
    : subsetValidation.code === "empty"
      ? t("flows.executeSubsetEmpty")
      : subsetValidation.code === "missingGetter"
        ? t("flows.executeSubsetMissingGetter")
        : subsetValidation.code === "missingPusher"
          ? t("flows.executeSubsetMissingPusher")
          : subsetValidation.code === "unknownInstance"
            ? t("flows.validation.unknownInstance", {
                id: subsetValidation.unknownId,
              })
            : t(`flows.validation.${subsetValidation.code}`);

  const handleRun = async () => {
    if (!flow) return;
    if (!subsetValidation.valid) {
      toast.error(statusMessage);
      return;
    }
    try {
      await executeFlow.mutateAsync({
        flowId: flow.id,
        includeNodes: orderedSelected,
      });
      toast.success(t("flows.executeStarted"));
      onClose();
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={Boolean(flow)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("flows.executeTitle", { name: flow?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("flows.executeDesc")}</DialogDescription>
        </DialogHeader>

        {flow && (
          <div className="space-y-3 py-1">
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => setSelected([...flow.nodes])}
              >
                {t("common.selectAll")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => setSelected([])}
              >
                {t("common.selectNone")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() =>
                  setSelected(
                    flow.nodes.filter((id) => !selected.includes(id)),
                  )
                }
              >
                {t("common.invertSelection")}
              </Button>
            </div>

            <div className="rounded-md border divide-y max-h-64 overflow-y-auto">
              {flow.nodes.map((nodeId) => {
                const inst = instanceMap[nodeId];
                return (
                  <label
                    key={nodeId}
                    className="flex items-center gap-3 px-3 py-2.5 text-sm cursor-pointer hover:bg-muted/40"
                  >
                    <Checkbox
                      checked={selected.includes(nodeId)}
                      onCheckedChange={() => toggle(nodeId)}
                    />
                    <span className="flex-1 min-w-0 font-mono text-xs truncate">
                      {inst
                        ? `${inst.plugin_name} / ${inst.identifier}`
                        : nodeId}
                    </span>
                    {inst && <RoleBadge role={inst.plugin_role} />}
                  </label>
                );
              })}
            </div>

            <div
              role="status"
              className={cn(
                "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
                subsetValidation.valid
                  ? "border-success/30 bg-success/8 text-foreground"
                  : "border-destructive/30 bg-destructive/8 text-destructive",
              )}
            >
              {subsetValidation.valid ? (
                <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              )}
              <span>{statusMessage}</span>
            </div>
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
            <Play className="h-3.5 w-3.5" />
            {t("flows.executeButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
