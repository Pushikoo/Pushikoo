import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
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
  ArrowDown,
  CheckCircle2,
  GripVertical,
  Plus,
  X,
} from "lucide-react";
import type { PluginInstance, PluginRole } from "@/api/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { validatePipelineOrder } from "./pipelineValidation";

const ZONES: PluginRole[] = ["getter", "processer", "pusher"];

export interface PipelineEditorProps {
  value: string[];
  onChange: (next: string[]) => void;
  instances: PluginInstance[];
}

export function PipelineEditor({
  value,
  onChange,
  instances,
}: PipelineEditorProps) {
  const { t } = useTranslation();
  const [selectedToAdd, setSelectedToAdd] = useState<Record<PluginRole, string>>(
    { getter: "", processer: "", pusher: "" },
  );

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

  // Partition nodes by role while keeping relative order
  const zoneNodes = useMemo(() => {
    const grouped: Record<PluginRole, string[]> = {
      getter: [],
      processer: [],
      pusher: [],
    };
    for (const id of value) {
      const role = instanceMap[id]?.plugin_role;
      if (role) grouped[role].push(id);
    }
    return grouped;
  }, [value, instanceMap]);

  const rebuildOrder = (grouped: Record<PluginRole, string[]>) => {
    onChange([...grouped.getter, ...grouped.processer, ...grouped.pusher]);
  };

  const handleDragEnd = (role: PluginRole, event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const list = zoneNodes[role];
    const oldIndex = list.indexOf(String(active.id));
    const newIndex = list.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    rebuildOrder({
      ...zoneNodes,
      [role]: arrayMove(list, oldIndex, newIndex),
    });
  };

  const handleAdd = (role: PluginRole) => {
    const targetId = selectedToAdd[role];
    if (!targetId) return;
    if (zoneNodes[role].includes(targetId)) return;
    rebuildOrder({
      ...zoneNodes,
      [role]: [...zoneNodes[role], targetId],
    });
    setSelectedToAdd((prev) => ({ ...prev, [role]: "" }));
  };

  const handleRemove = (role: PluginRole, id: string) => {
    rebuildOrder({
      ...zoneNodes,
      [role]: zoneNodes[role].filter((x) => x !== id),
    });
  };

  const validationText = validation.valid
    ? t("flows.pipelineValid", {
        getters: validation.counts.getter,
        processers: validation.counts.processer,
        pushers: validation.counts.pusher,
      })
    : validation.code === "unknownInstance"
      ? t("flows.validation.unknownInstance", { id: validation.unknownId })
      : t(`flows.validation.${validation.code}`);

  return (
    <div className="space-y-3">
      <div className="space-y-0.5">
        <div className="text-sm font-medium">{t("flows.pipelineEditorTitle")}</div>
        <p className="text-xs text-muted-foreground">
          {t("flows.pipelineEditorHint")}
        </p>
      </div>

      <div className="space-y-2">
        {ZONES.map((role, zoneIdx) => {
          const nodes = zoneNodes[role];
          const available = instances.filter(
            (inst) => inst.plugin_role === role && !nodes.includes(inst.id),
          );
          const roleColor =
            role === "getter"
              ? "border-info/35 bg-info/5"
              : role === "processer"
                ? "border-border bg-muted/35"
                : "border-primary/35 bg-primary/5";

          return (
            <div key={role}>
              <div className={cn("rounded-lg border p-3 space-y-2.5", roleColor)}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        role === "getter"
                          ? "info"
                          : role === "processer"
                            ? "secondary"
                            : "default"
                      }
                    >
                      {t(`roles.${role}`)}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {t(`roles.${role}Desc`)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      ({nodes.length})
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 w-full sm:w-auto">
                    <Select
                      value={selectedToAdd[role]}
                      onValueChange={(val) =>
                        setSelectedToAdd((prev) => ({ ...prev, [role]: val }))
                      }
                      disabled={available.length === 0}
                    >
                      <SelectTrigger className="h-8 text-xs min-w-[180px] flex-1 sm:w-[220px] bg-background">
                        <SelectValue
                          placeholder={
                            available.length === 0
                              ? t("flows.noAvailableInstances")
                              : t("flows.addNodeToZone")
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {available.map((inst) => (
                          <SelectItem key={inst.id} value={inst.id}>
                            <span className="font-mono text-xs">
                              {inst.plugin_name} / {inst.identifier}
                            </span>
                            {inst.needs_config_fix ? " ⚠" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2.5"
                      disabled={!selectedToAdd[role]}
                      onClick={() => handleAdd(role)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("common.add")}
                    </Button>
                  </div>
                </div>

                {nodes.length === 0 ? (
                  <div className="rounded-md border border-dashed bg-background/50 py-3 text-center text-xs text-muted-foreground">
                    {t("flows.noNodesInZone")}
                  </div>
                ) : (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={(event) => handleDragEnd(role, event)}
                  >
                    <SortableContext
                      items={nodes}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-1.5">
                        {nodes.map((id, idx) => (
                          <SortableNodeCard
                            key={id}
                            id={id}
                            index={idx}
                            instance={instanceMap[id]}
                            onRemove={() => handleRemove(role, id)}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </div>

              {zoneIdx < ZONES.length - 1 && (
                <div className="flex justify-center py-1 text-muted-foreground">
                  <ArrowDown className="h-4 w-4" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Validation feedback */}
      <div
        className={cn(
          "flex items-center gap-2 rounded-md border px-3 py-2 text-xs",
          validation.valid
            ? "border-success/30 bg-success/8 text-foreground"
            : "border-destructive/30 bg-destructive/8 text-destructive",
        )}
        role="status"
      >
        {validation.valid ? (
          <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
        ) : (
          <AlertCircle className="h-4 w-4 text-destructive shrink-0" />
        )}
        <span>{validationText}</span>
      </div>
    </div>
  );
}

function SortableNodeCard({
  id,
  index,
  instance,
  onRemove,
}: {
  id: string;
  index: number;
  instance?: PluginInstance;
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

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 shadow-xs",
        isDragging && "opacity-75 ring-2 ring-primary z-10",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing touch-none"
        aria-label={t("flows.dragHandle")}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <span className="text-[11px] font-mono text-muted-foreground w-5">
        {String(index + 1).padStart(2, "0")}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium truncate">
          {instance ? `${instance.plugin_name} / ${instance.identifier}` : id}
        </div>
      </div>
      {instance?.needs_config_fix && (
        <Badge variant="warning" className="text-[10px] px-1.5 py-0">
          {t("instances.needsFixBadge")}
        </Badge>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t("flows.removeNode")}
        onClick={onRemove}
      >
        <X className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
      </Button>
    </div>
  );
}
