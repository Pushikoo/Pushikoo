import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { toast } from "sonner";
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
      toast.error(t("messages.selectPushersRequired"));
      return;
    }
    try {
      await manualSend.mutateAsync({
        pusher_ids: selected,
        message_ids: messageIds.length ? messageIds : undefined,
        item_ids: itemIds.length ? itemIds : undefined,
      });
      toast.success(t("messages.resendSuccess", { count: selected.length }));
      onOpenChange(false);
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4 text-primary" />
            {t("messages.resendDialogTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("messages.resendDialogDesc", { count })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-2">
          <div className="text-xs font-medium text-muted-foreground">
            {t("messages.selectPushers")}
          </div>
          <div className="rounded-md border divide-y max-h-60 overflow-y-auto">
            {pushers.map((p) => {
              const checked = selected.includes(p.id);
              return (
                <label
                  key={p.id}
                  className="flex items-center gap-3 px-3 py-2.5 text-sm cursor-pointer hover:bg-muted/40"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggle(p.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-xs truncate">
                      {p.identifier}
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground truncate">
                      {p.plugin_name}
                    </div>
                  </div>
                  {p.needs_config_fix && (
                    <Badge variant="warning" className="text-[10px]">
                      {t("instances.needsFixBadge")}
                    </Badge>
                  )}
                </label>
              );
            })}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSubmit()}
            disabled={selected.length === 0 || manualSend.isPending}
          >
            <Send className="h-3.5 w-3.5" />
            {t("messages.resendConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
