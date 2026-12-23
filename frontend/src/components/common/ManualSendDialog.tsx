import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { useInstancesQuery, useManualSendMutation } from "@/api/hooks";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { shortPluginName } from "@/lib/pluginName";
import { toastError } from "@/lib/toastError";

export function ManualSendDialog({
  open,
  onOpenChange,
  messageIds = [],
  itemIds = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messageIds?: string[];
  itemIds?: string[];
}) {
  const { t } = useTranslation();
  const instancesQuery = useInstancesQuery();
  const manualSend = useManualSendMutation();
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (open) setSelected([]);
  }, [open]);

  const pushers = (instancesQuery.data ?? []).filter(
    (inst) => inst.plugin_role === "pusher",
  );

  const count = messageIds.length || itemIds.length;

  const toggle = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSubmit = async () => {
    if (selected.length === 0) {
      toast.add({ title: t("messages.selectPushersRequired"), type: "error" });
      return;
    }
    try {
      await manualSend.mutateAsync({
        pusher_ids: selected,
        message_ids: messageIds.length ? messageIds : undefined,
        item_ids: itemIds.length ? itemIds : undefined,
      });
      toast.add({
        title: t("messages.resendSuccess", { count: selected.length }),
        type: "success",
      });
      onOpenChange(false);
    } catch (err) {
      toastError(err, "common.actionFailed", t);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("messages.resendDialogTitle")}</DialogTitle>
          <DialogDescription>
            {t("messages.resendDialogDesc", { count })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("messages.selectPushers")}
          </span>
          {pushers.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-6 text-center">
              <p className="text-sm text-muted-foreground">
                {t("messages.noPushersTitle")}
              </p>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                onClick={() => onOpenChange(false)}
                render={<Link to="/instances" />}
              >
                {t("messages.noPushersAction")}
              </Button>
            </div>
          ) : (
            <ScrollArea className="max-h-60 rounded-lg border">
              <div className="flex flex-col divide-y">
                {pushers.map((p) => {
                  const checked = selected.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggle(p.id)}
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm font-medium">
                          {p.identifier}
                        </span>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="w-fit max-w-full truncate text-xs text-muted-foreground" />
                            }
                          >
                            {shortPluginName(p.plugin_name)}
                          </TooltipTrigger>
                          <TooltipContent>{p.plugin_name}</TooltipContent>
                        </Tooltip>
                      </div>
                      {p.needs_config_fix && (
                        <Badge variant="warning">
                          {t("instances.needsFixBadge")}
                        </Badge>
                      )}
                    </label>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          {pushers.length > 0 && (
            <Button
              onClick={() => void handleSubmit()}
              disabled={manualSend.isPending}
            >
              {manualSend.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Send data-icon="inline-start" />
              )}
              {t("messages.resendConfirm")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
