import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  GripVertical,
  Plus,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { PluginInstance, PluginRole } from "@/api/types";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { validatePipelineOrder } from "./pipelineValidation";

export interface PipelineEditorProps {
  value: string[];
  onChange: (next: string[]) => void;
  instances: PluginInstance[];
}

function shortPluginName(pluginName: string): string {
  return pluginName
    .replace(/^pushikoo-(getter|processer|pusher)-/i, "")
    .replace(/^pushikoo-/i, "")
    .replace(/-(getter|processer|pusher)$/i, "");
}

function roleIcon(role?: PluginRole) {
  if (role === "getter") return <Download />;
  if (role === "processer") return <SlidersHorizontal />;
  if (role === "pusher") return <Send />;
  return null;
}

export function PipelineEditor({
  value,
  onChange,
  instances,
}: PipelineEditorProps) {
  const { t } = useTranslation();
  const [selectedToAdd, setSelectedToAdd] = useState<string | null>(null);

  const instanceMap = useMemo(() => {
    const map: Record<string, PluginInstance> = {};
    for (const inst of instances) map[inst.id] = inst;
    return map;
  }, [instances]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const validation = useMemo(
    () => validatePipelineOrder(value, instanceMap),
    [value, instanceMap],
  );

  const available = useMemo(
    () => instances.filter((inst) => !value.includes(inst.id)),
    [instances, value],
  );

  const selectItems = useMemo(
    () =>
      available.map((inst) => ({
        value: inst.id,
        label: `[${t(`roles.${inst.plugin_role}`)}] ${shortPluginName(inst.plugin_name)} / ${inst.identifier}`,
      })),
    [available, t],
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = value.indexOf(String(active.id));
    const newIndex = value.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    onChange(arrayMove(value, oldIndex, newIndex));
  };

  const handleAdd = () => {
    if (!selectedToAdd || value.includes(selectedToAdd)) return;
    onChange([...value, selectedToAdd]);
    setSelectedToAdd(null);
  };

  const handleRemove = (id: string) => {
    onChange(value.filter((x) => x !== id));
  };

  const validationText = !validation.valid
    ? validation.code === "unknownInstance"
      ? t("flows.validation.unknownInstance", { id: validation.unknownId })
      : t(`flows.validation.${validation.code}`)
    : validation.warning === "trailingNodesAfterPusher"
      ? t("flows.trailingNodesWarning", { count: validation.trailingCount })
      : t("flows.pipelineValid", {
          getters: validation.counts.getter,
          processers: validation.counts.processer,
          pushers: validation.counts.pusher,
        });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{t("flows.pipelineEditorTitle")}</span>
        <p className="text-xs text-muted-foreground">
          {t("flows.pipelineEditorHint")}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <Select
          items={selectItems}
          value={selectedToAdd}
          onValueChange={(val) => setSelectedToAdd(val)}
          disabled={available.length === 0}
        >
          <SelectTrigger className="flex-1 bg-background">
            <SelectValue
              placeholder={
                available.length === 0
                  ? t("flows.noAvailableInstances")
                  : t("flows.addNodePlaceholder")
              }
            />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {available.map((inst) => (
                <SelectItem key={inst.id} value={inst.id}>
                  <span className="flex items-center gap-2">
                    <Badge
                      variant={
                        inst.plugin_role === "getter"
                          ? "info"
                          : inst.plugin_role === "processer"
                            ? "secondary"
                            : "default"
                      }
                    >
                      {t(`roles.${inst.plugin_role}`)}
                    </Badge>
                    <span className="truncate font-mono text-xs">
                      {shortPluginName(inst.plugin_name)} / {inst.identifier}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!selectedToAdd}
          onClick={handleAdd}
        >
          <Plus data-icon="inline-start" />
          {t("common.add")}
        </Button>
      </div>

      {value.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 py-6 text-center text-xs text-muted-foreground">
          {t("flows.noNodesInPipeline")}
        </div>
      ) : (
        <div className="rounded-lg border bg-muted/20 p-2.5">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={value}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col gap-1.5">
                {value.map((id, idx) => {
                  const isTrailing =
                    validation.lastPusherIndex >= 0 &&
                    idx > validation.lastPusherIndex;
                  return (
                    <SortableNodeCard
                      key={id}
                      id={id}
                      index={idx}
                      instance={instanceMap[id]}
                      isTrailing={isTrailing}
                      onRemove={() => handleRemove(id)}
                    />
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      )}

      <Alert
        variant={
          !validation.valid
            ? "destructive"
            : validation.warning
              ? "warning"
              : "default"
        }
        className={cn(
          "py-2",
          validation.valid &&
            !validation.warning &&
            "border-success/35 bg-success/10",
        )}
        role="status"
      >
        {!validation.valid ? (
          <AlertCircle />
        ) : validation.warning ? (
          <AlertTriangle />
        ) : (
          <CheckCircle2 className="text-success" />
        )}
        <AlertDescription
          className={
            validation.valid && !validation.warning
              ? "text-foreground"
              : undefined
          }
        >
          {validationText}
        </AlertDescription>
      </Alert>
    </div>
  );
}

function SortableNodeCard({
  id,
  index,
  instance,
  isTrailing,
  onRemove,
}: {
  id: string;
  index: number;
  instance?: PluginInstance;
  isTrailing: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const role = instance?.plugin_role;
  const label = instance
    ? `${shortPluginName(instance.plugin_name)} / ${instance.identifier}`
    : id;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 transition-shadow",
        isTrailing && "opacity-70 border-dashed",
        isDragging && "z-10 opacity-90 shadow-md ring-2 ring-ring/40",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
        aria-label={t("flows.dragHandle")}
      >
        <GripVertical className="size-4" />
      </button>
      <span className="w-5 font-mono text-[11px] text-muted-foreground tabular-nums">
        {String(index + 1).padStart(2, "0")}
      </span>
      {role && (
        <Badge
          variant={
            role === "getter"
              ? "info"
              : role === "processer"
                ? "secondary"
                : "default"
          }
        >
          {roleIcon(role)}
          {t(`roles.${role}`)}
        </Badge>
      )}
      {instance ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium" />
            }
          >
            {label}
          </TooltipTrigger>
          <TooltipContent>
            <span className="font-mono text-xs">{instance.plugin_name}</span>
          </TooltipContent>
        </Tooltip>
      ) : (
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">
          {label}
        </span>
      )}
      {isTrailing && (
        <Badge variant="warning">{t("flows.trailingNodeBadge")}</Badge>
      )}
      {instance?.needs_config_fix && (
        <Badge variant="warning">{t("instances.needsFixBadge")}</Badge>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("flows.removeNode")}
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  );
}
