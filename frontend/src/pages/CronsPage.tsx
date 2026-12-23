import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "@/components/ui/toast";
import {
  useCreateCronMutation,
  useCronsQuery,
  useDeleteCronMutation,
  useFlowsQuery,
  useSystemSettingsQuery,
  useUpdateCronMutation,
} from "@/api/hooks";
import type { CronSchedule, Flow } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { CronEditor } from "@/components/cron/CronEditor";
import {
  describeCron,
  getNextCronRuns,
  parseCronExpression,
} from "@/components/cron/cronUtils";
import { useUrlState } from "@/hooks/useUrlState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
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
import { toastError } from "@/lib/toastError";
import { formatDateTime, getIntlLocale } from "@/lib/utils";

export function CronsPage() {
  const { t, i18n } = useTranslation();
  const cronsQuery = useCronsQuery();
  const flowsQuery = useFlowsQuery();
  const systemQuery = useSystemSettingsQuery();
  const updateCron = useUpdateCronMutation();
  const deleteCron = useDeleteCronMutation();

  const [flowFilter, setFlowFilter] = useUrlState("flow", "all");
  const [editing, setEditing] = useState<CronSchedule | "new" | null>(null);
  const [deleting, setDeleting] = useState<CronSchedule | null>(null);
  const [pendingToggleIds, setPendingToggleIds] = useState<Set<string>>(
    () => new Set(),
  );

  // CRN-6: No hardcoded fallback timezone while loading
  const timezone = systemQuery.data?.timezone;

  const flowMap = useMemo(() => {
    const map: Record<string, Flow> = {};
    for (const f of flowsQuery.data ?? []) map[f.id] = f;
    return map;
  }, [flowsQuery.data]);

  const flowFilterItems = useMemo(
    () => [
      { value: "all", label: t("executions.allFlows") },
      ...(flowsQuery.data ?? []).map((f) => ({ value: f.id, label: f.name })),
    ],
    [flowsQuery.data, t],
  );

  const filteredCrons = useMemo(() => {
    const list = cronsQuery.data ?? [];
    if (flowFilter === "all") return list;
    return list.filter((c) => c.flow_id === flowFilter);
  }, [cronsQuery.data, flowFilter]);

  const handleToggle = async (cron: CronSchedule, enabled: boolean) => {
    setPendingToggleIds((prev) => new Set(prev).add(cron.id));
    try {
      await updateCron.mutateAsync({ cronId: cron.id, patch: { enabled } });
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    } finally {
      setPendingToggleIds((prev) => {
        const next = new Set(prev);
        next.delete(cron.id);
        return next;
      });
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteCron.mutateAsync(deleting.id);
      toast.add({ title: t("crons.deleted"), type: "success" });
      setDeleting(null);
    } catch (err) {
      toastError(err, "common.deleteFailed", t);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("crons.title")}
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("crons.createCron")}
          </Button>
        }
      />

      {(flowsQuery.data ?? []).length > 0 && (
        <div className="flex items-center gap-2">
          <Select
            items={flowFilterItems}
            value={flowFilter}
            onValueChange={(v) => v && setFlowFilter(v)}
          >
            <SelectTrigger className="h-9 w-52 rounded-md bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {flowFilterItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      )}

      <Card className="gap-0 py-0">
        {cronsQuery.isLoading || flowsQuery.isLoading ? (
          <TableSkeleton rows={4} cols={5} />
        ) : cronsQuery.isError ? (
          <ErrorState
            error={cronsQuery.error}
            onRetry={() => void cronsQuery.refetch()}
          />
        ) : filteredCrons.length === 0 ? (
          <EmptyState
            icon={<Clock />}
            title={
              flowFilter !== "all" ? t("common.noResults") : t("crons.emptyTitle")
            }
            description={flowFilter !== "all" ? undefined : t("crons.emptyDesc")}
            action={
              flowFilter !== "all" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setFlowFilter("all")}
                >
                  {t("common.clearFilters")}
                </Button>
              ) : (
                <Button size="sm" onClick={() => setEditing("new")}>
                  <Plus data-icon="inline-start" />
                  {t("crons.createCron")}
                </Button>
              )
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("crons.colFlow")}</TableHead>
                <TableHead>{t("crons.colReadable")}</TableHead>
                <TableHead>{t("crons.colNextRun")}</TableHead>
                <TableHead>{t("crons.colEnabled")}</TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("crons.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCrons.map((cron) => {
                const parsed = parseCronExpression(cron.expression);
                const flowName = flowMap[cron.flow_id]?.name ?? cron.flow_id;
                const next =
                  cron.enabled && timezone
                    ? getNextCronRuns(cron.expression, 1, timezone)[0]
                    : undefined;
                const readable = describeCron(cron.expression, i18n.language);
                const isToggling = pendingToggleIds.has(cron.id);
                return (
                  <TableRow key={cron.id}>
                    <TableCell className="pl-4 text-sm font-medium">
                      {flowName}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm text-foreground">
                          {readable || cron.expression}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="font-mono text-xs text-muted-foreground">
                            {cron.expression}
                          </code>
                          {parsed.valid && parsed.fieldCount >= 6 && (
                            <Badge variant="outline">
                              {t("crons.hasSeconds")}
                            </Badge>
                          )}
                          {parsed.valid && parsed.fieldCount === 7 && (
                            <Badge variant="outline">
                              {t("crons.hasYear")}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {!cron.enabled ? (
                        "—"
                      ) : !timezone ? (
                        <Skeleton className="h-3.5 w-28" />
                      ) : next ? (
                        formatDateTime(
                          next.toISOString(),
                          getIntlLocale(i18n.language),
                          timezone,
                        )
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={cron.enabled}
                        disabled={isToggling}
                        aria-label={t("crons.toggleLabel", { name: flowName })}
                        onCheckedChange={(checked) =>
                          void handleToggle(cron, checked)
                        }
                      />
                    </TableCell>
                    <TableCell className="sticky right-0 bg-card pr-4">
                      <div className="flex items-center justify-end gap-0.5">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("common.edit")}
                                onClick={() => setEditing(cron)}
                              />
                            }
                          >
                            <Pencil />
                          </TooltipTrigger>
                          <TooltipContent>{t("common.edit")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t("common.delete")}
                                onClick={() => setDeleting(cron)}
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

      <CronDialog
        cron={editing}
        flows={flowsQuery.data ?? []}
        timezone={timezone}
        onClose={() => setEditing(null)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        variant="destructive"
        title={t("crons.deleteConfirmTitle")}
        description={t("crons.deleteConfirmDesc", {
          flow: deleting
            ? (flowMap[deleting.flow_id]?.name ?? deleting.flow_id)
            : "",
          expr: deleting?.expression ?? "",
        })}
        confirmLabel={t("common.delete")}
        loading={deleteCron.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}

function CronDialog({
  cron,
  flows,
  timezone,
  onClose,
}: {
  cron: CronSchedule | "new" | null;
  flows: Flow[];
  timezone?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const createCron = useCreateCronMutation();
  const updateCron = useUpdateCronMutation();

  const [flowId, setFlowId] = useState("");
  const [expression, setExpression] = useState("0 * * * *");
  const [enabled, setEnabled] = useState(true);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const initialRef = useRef({
    flowId: "",
    expression: "0 * * * *",
    enabled: true,
  });

  useEffect(() => {
    setConfirmDiscard(false);
    if (cron === "new") {
      const initFlow = flows[0]?.id ?? "";
      setFlowId(initFlow);
      setExpression("0 * * * *");
      setEnabled(true);
      initialRef.current = {
        flowId: initFlow,
        expression: "0 * * * *",
        enabled: true,
      };
    } else if (cron) {
      setFlowId(cron.flow_id);
      setExpression(cron.expression);
      setEnabled(cron.enabled);
      initialRef.current = {
        flowId: cron.flow_id,
        expression: cron.expression,
        enabled: cron.enabled,
      };
    }
  }, [cron, flows]);

  const isDirty =
    cron !== null &&
    (flowId !== initialRef.current.flowId ||
      expression !== initialRef.current.expression ||
      enabled !== initialRef.current.enabled);

  const flowItems = flows.map((f) => ({ value: f.id, label: f.name }));
  const parsed = parseCronExpression(expression);
  const canSave = Boolean(flowId) && parsed.valid;
  const saving = createCron.isPending || updateCron.isPending;

  const requestClose = () => {
    if (isDirty) setConfirmDiscard(true);
    else onClose();
  };

  const handleSave = async () => {
    if (!canSave) return;
    try {
      if (cron === "new") {
        await createCron.mutateAsync({
          flow_id: flowId,
          expression: expression.trim(),
          enabled,
        });
        toast.add({ title: t("crons.created"), type: "success" });
      } else if (cron) {
        await updateCron.mutateAsync({
          cronId: cron.id,
          patch: { flow_id: flowId, expression: expression.trim(), enabled },
        });
        toast.add({ title: t("crons.updated"), type: "success" });
      }
      onClose();
    } catch (err) {
      toastError(err, "common.saveFailed", t);
    }
  };

  return (
    <>
      <Dialog
        open={Boolean(cron)}
        onOpenChange={(open) => !open && requestClose()}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {cron === "new" ? t("crons.createCron") : t("crons.editCron")}
            </DialogTitle>
          </DialogHeader>

          <ScrollArea className="-mx-4 -mb-4 max-h-[68vh] border-t border-border/60 bg-background/40">
            <div className="flex flex-col gap-5 px-5 py-4">
              <Field>
                <FieldLabel>{t("crons.selectFlow")}</FieldLabel>
                <Select
                  items={flowItems}
                  value={flowId || null}
                  onValueChange={(v) => v && setFlowId(v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("crons.selectFlow")} />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {flowItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <CronEditor
                value={expression}
                onChange={setExpression}
                timezone={timezone}
              />

              <Field
                orientation="horizontal"
                className="justify-between rounded-lg border px-3 py-2.5"
              >
                <FieldLabel htmlFor="cron-enabled" className="cursor-pointer">
                  {t("crons.enabledLabel")}
                </FieldLabel>
                <Switch
                  id="cron-enabled"
                  checked={enabled}
                  onCheckedChange={setEnabled}
                />
              </Field>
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
