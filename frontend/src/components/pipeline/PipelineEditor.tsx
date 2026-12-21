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
  ArrowDown,
  CheckCircle2,
  GripVertical,
  Plus,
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
  const [selectedToAdd, setSelectedToAdd] = useState<
    Record<PluginRole, string | null>
  >({ getter: null, processer: null, pusher: null });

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
    if (!targetId || zoneNodes[role].includes(targetId)) return;
    rebuildOrder({
      ...zoneNodes,
      [role]: [...zoneNodes[role], targetId],
    });
    setSelectedToAdd((prev) => ({ ...prev, [role]: null }));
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
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{t("flows.pipelineEditorTitle")}</span>
        <p className="text-xs text-muted-foreground">
          {t("flows.pipelineEditorHint")}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        {ZONES.map((role, zoneIdx) => {
          const nodes = zoneNodes[role];
          const available = instances.filter(
            (inst) => inst.plugin_role === role && !nodes.includes(inst.id),
          );
          const selectItems = available.map((inst) => ({
            value: inst.id,
            label: `${inst.plugin_name} / ${inst.identifier}${inst.needs_config_fix ? " !" : ""}`,
          }));

          return (
            <div key={role} className="flex flex-col gap-1.5">
              <div className="flex flex-col gap-2.5 rounded-lg border bg-muted/20 p-3">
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
                    <span className="text-xs text-muted-foreground tabular-nums">
                      ({nodes.length})
                    </span>
                  </div>

                  <div className="flex w-full items-center gap-1.5 sm:w-auto">
                    <Select
                      items={selectItems}
                      value={selectedToAdd[role]}
                      onValueChange={(val) =>
                        setSelectedToAdd((prev) => ({ ...prev, [role]: val }))
                      }
                      disabled={available.length === 0}
                    >
                      <SelectTrigger size="sm" className="min-w-44 flex-1 bg-background sm:w-56">
                        <SelectValue
                          placeholder={
                            available.length === 0
                              ? t("flows.noAvailableInstances")
                              : t("flows.addNodeToZone")
                          }
                        />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {available.map((inst) => (
                            <SelectItem key={inst.id} value={inst.id}>
                              <span className="truncate font-mono text-xs">
                                {inst.plugin_name} / {inst.identifier}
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
                      disabled={!selectedToAdd[role]}
                      onClick={() => handleAdd(role)}
                    >
                      <Plus data-icon="inline-start" />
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
                      <div className="flex flex-col gap-1.5">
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
                <div className="flex justify-center text-muted-foreground" aria-hidden="true">
                  <ArrowDown className="size-3.5" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Alert
        variant={validation.valid ? "default" : "destructive"}
        className={cn(
          "py-2",
          validation.valid && "border-success/35 bg-success/10",
        )}
        role="status"
      >
        {validation.valid ? (
          <CheckCircle2 className="text-success" />
        ) : (
          <AlertCircle />
        )}
        <AlertDescription className={validation.valid ? "text-foreground" : undefined}>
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
        "flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 transition-shadow",
        isDragging && "z-10 opacity-85 shadow-md ring-2 ring-ring/40",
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
      <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">
        {instance ? `${instance.plugin_name} / ${instance.identifier}` : id}
      </span>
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
