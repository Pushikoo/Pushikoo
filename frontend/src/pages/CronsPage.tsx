import { useEffect, useMemo, useState } from "react";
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
import { formatDateTime, getIntlLocale } from "@/lib/utils";

export function CronsPage() {
  const { t, i18n } = useTranslation();
  const cronsQuery = useCronsQuery();
  const flowsQuery = useFlowsQuery();
  const systemQuery = useSystemSettingsQuery();
  const updateCron = useUpdateCronMutation();
  const deleteCron = useDeleteCronMutation();

  const [editing, setEditing] = useState<CronSchedule | "new" | null>(null);
  const [deleting, setDeleting] = useState<CronSchedule | null>(null);

  const timezone = systemQuery.data?.timezone ?? "Asia/Shanghai";

  const flowMap = useMemo(() => {
    const map: Record<string, Flow> = {};
    for (const f of flowsQuery.data ?? []) map[f.id] = f;
    return map;
  }, [flowsQuery.data]);

  const handleToggle = async (cron: CronSchedule, enabled: boolean) => {
    try {
      await updateCron.mutateAsync({ cronId: cron.id, patch: { enabled } });
      toast.add({ title: t("crons.updated"), type: "success" });
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteCron.mutateAsync(deleting.id);
      toast.add({ title: t("crons.deleted"), type: "success" });
      setDeleting(null);
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("crons.title")}
        badge={
          <Badge variant="muted" className="font-mono">
            <Clock />
            {timezone}
          </Badge>
        }
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("crons.createCron")}
          </Button>
        }
      />

      <Card className="gap-0 py-0">
        {cronsQuery.isLoading || flowsQuery.isLoading ? (
          <TableSkeleton rows={4} cols={6} />
        ) : cronsQuery.isError ? (
          <ErrorState
            error={cronsQuery.error}
            onRetry={() => void cronsQuery.refetch()}
          />
        ) : (cronsQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<Clock />}
            title={t("crons.emptyTitle")}
            description={t("crons.emptyDesc")}
            action={
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus data-icon="inline-start" />
                {t("crons.createCron")}
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("crons.colFlow")}</TableHead>
                <TableHead>{t("crons.colExpression")}</TableHead>
                <TableHead>{t("crons.colReadable")}</TableHead>
                <TableHead>{t("crons.colNextRun")}</TableHead>
                <TableHead>{t("crons.colEnabled")}</TableHead>
                <TableHead className="pr-4 text-right">
                  {t("crons.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(cronsQuery.data ?? []).map((cron) => {
                const parsed = parseCronExpression(cron.expression);
                const next = cron.enabled
                  ? getNextCronRuns(cron.expression, 1, timezone)[0]
                  : undefined;
                return (
                  <TableRow key={cron.id}>
                    <TableCell className="pl-4 text-sm font-medium">
                      {flowMap[cron.flow_id]?.name ?? cron.flow_id}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <code className="rounded-md border border-border/80 bg-muted/60 px-2 py-0.5 font-mono text-[11.5px] font-medium text-foreground">
                          {cron.expression}
                        </code>
                        {parsed.valid && parsed.fieldCount !== 5 && (
                          <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] font-mono tabular-nums">
                            {parsed.fieldCount}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-64 truncate text-xs text-muted-foreground">
                      {describeCron(cron.expression, i18n.language) || "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {next
                        ? formatDateTime(
                            next.toISOString(),
                            getIntlLocale(i18n.language),
                            timezone,
                          )
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={cron.enabled}
                        onCheckedChange={(checked) =>
                          void handleToggle(cron, checked)
                        }
                      />
                    </TableCell>
                    <TableCell className="pr-4">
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
  timezone: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const createCron = useCreateCronMutation();
  const updateCron = useUpdateCronMutation();

  const [flowId, setFlowId] = useState("");
  const [expression, setExpression] = useState("0 * * * *");
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    if (cron === "new") {
      setFlowId(flows[0]?.id ?? "");
      setExpression("0 * * * *");
      setEnabled(true);
    } else if (cron) {
      setFlowId(cron.flow_id);
      setExpression(cron.expression);
      setEnabled(cron.enabled);
    }
  }, [cron, flows]);

  const flowItems = flows.map((f) => ({ value: f.id, label: f.name }));
  const parsed = parseCronExpression(expression);
  const canSave = Boolean(flowId) && parsed.valid;
  const saving = createCron.isPending || updateCron.isPending;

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
    } catch {
      toast.add({ title: t("common.error"), type: "error" });
    }
  };

  return (
    <Dialog open={Boolean(cron)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {cron === "new" ? t("crons.createCron") : t("crons.editCron")}
          </DialogTitle>
        </DialogHeader>

        <ScrollArea className="-mx-4 -mb-4 max-h-[68vh] border-t border-border/60 bg-background/40">
          <div className="flex flex-col gap-4 px-5 py-4">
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
  );
}
