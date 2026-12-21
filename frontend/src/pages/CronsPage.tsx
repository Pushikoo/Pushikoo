import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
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
  LoadingState,
  PageHeader,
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
import { formatDateTime } from "@/lib/utils";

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
      toast.success(t("crons.updated"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteCron.mutateAsync(deleting.id);
      toast.success(t("crons.deleted"));
      setDeleting(null);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("crons.title")}
        description={t("crons.subtitle")}
        badge={
          <Badge variant="muted" className="font-mono text-xs">
            <Clock className="h-3 w-3" />
            {t("crons.timezoneBadge", { tz: timezone })}
          </Badge>
        }
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" />
            {t("crons.createCron")}
          </Button>
        }
      />

      <Card>
        {cronsQuery.isLoading || flowsQuery.isLoading ? (
          <LoadingState />
        ) : cronsQuery.isError ? (
          <ErrorState error={cronsQuery.error} onRetry={() => void cronsQuery.refetch()} />
        ) : (cronsQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<Clock className="h-5 w-5" />}
            title={t("crons.emptyTitle")}
            description={t("crons.emptyDesc")}
            action={
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" />
                {t("crons.createCron")}
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("crons.colFlow")}</TableHead>
                <TableHead>{t("crons.colExpression")}</TableHead>
                <TableHead>{t("crons.colReadable")}</TableHead>
                <TableHead>{t("crons.colNextRun")}</TableHead>
                <TableHead>{t("crons.colEnabled")}</TableHead>
                <TableHead className="text-right">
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
                    <TableCell className="font-medium text-sm">
                      {flowMap[cron.flow_id]?.name ?? cron.flow_id}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <code className="rounded bg-muted px-2 py-0.5 text-xs font-mono">
                          {cron.expression}
                        </code>
                        {parsed.valid && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0"
                          >
                            {parsed.fieldCount}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-[260px]">
                      {describeCron(cron.expression, i18n.language) || "—"}
                    </TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground whitespace-nowrap">
                      {next
                        ? formatDateTime(
                            next.toISOString(),
                            i18n.language === "en" ? "en-US" : "zh-CN",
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
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("common.edit")}
                          onClick={() => setEditing(cron)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("common.delete")}
                          onClick={() => setDeleting(cron)}
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                        </Button>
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
          flow: deleting ? flowMap[deleting.flow_id]?.name ?? deleting.flow_id : "",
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

  const parsed = parseCronExpression(expression);
  const canSave = Boolean(flowId) && parsed.valid;

  const handleSave = async () => {
    if (!canSave) return;
    try {
      if (cron === "new") {
        await createCron.mutateAsync({
          flow_id: flowId,
          expression: expression.trim(),
          enabled,
        });
        toast.success(t("crons.created"));
      } else if (cron) {
        await updateCron.mutateAsync({
          cronId: cron.id,
          patch: { flow_id: flowId, expression: expression.trim(), enabled },
        });
        toast.success(t("crons.updated"));
      }
      onClose();
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={Boolean(cron)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {cron === "new" ? t("crons.createCron") : t("crons.editCron")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <Label>{t("crons.selectFlow")}</Label>
            <Select value={flowId} onValueChange={setFlowId}>
              <SelectTrigger>
                <SelectValue placeholder={t("crons.selectFlow")} />
              </SelectTrigger>
              <SelectContent>
                {flows.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <CronEditor
            value={expression}
            onChange={setExpression}
            timezone={timezone}
          />

          <div className="flex items-center justify-between rounded-md border px-3 py-2.5">
            <Label htmlFor="cron-enabled" className="cursor-pointer">
              {t("crons.enabledLabel")}
            </Label>
            <Switch
              id="cron-enabled"
              checked={enabled}
              onCheckedChange={setEnabled}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={!canSave || createCron.isPending || updateCron.isPending}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
