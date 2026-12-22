import type { PluginInstance } from "@/api/types";

export type PipelineValidationCode =
  | "empty"
  | "missingGetter"
  | "firstNodeNotGetter"
  | "missingPusher"
  | "unknownInstance";

export type PipelineWarningCode = "trailingNodesAfterPusher";

export interface PipelineValidationResult {
  valid: boolean;
  code?: PipelineValidationCode;
  warning?: PipelineWarningCode;
  trailingCount: number;
  lastPusherIndex: number;
  unknownId?: string;
  counts: {
    getter: number;
    processer: number;
    pusher: number;
  };
}

/**
 * Validates a free-order pipeline:
 * - Nodes execute sequentially from start to end.
 * - Errors: empty, unknown instance, no getter, first node is not a getter, no pusher.
 * - Warning (still saveable): nodes placed after the last pusher have no effect.
 */
export function validatePipelineOrder(
  nodeIds: string[],
  instanceMap: Record<string, Pick<PluginInstance, "id" | "plugin_role">>,
): PipelineValidationResult {
  const counts = { getter: 0, processer: 0, pusher: 0 };

  if (nodeIds.length === 0) {
    return {
      valid: false,
      code: "empty",
      trailingCount: 0,
      lastPusherIndex: -1,
      counts,
    };
  }

  let lastPusherIndex = -1;

  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i]!;
    const inst = instanceMap[id];
    if (!inst) {
      return {
        valid: false,
        code: "unknownInstance",
        unknownId: id,
        trailingCount: 0,
        lastPusherIndex,
        counts,
      };
    }
    counts[inst.plugin_role] += 1;
    if (inst.plugin_role === "pusher") {
      lastPusherIndex = i;
    }
  }

  if (counts.getter === 0) {
    return {
      valid: false,
      code: "missingGetter",
      trailingCount: 0,
      lastPusherIndex,
      counts,
    };
  }

  const firstInst = instanceMap[nodeIds[0]!]!;
  if (firstInst.plugin_role !== "getter") {
    return {
      valid: false,
      code: "firstNodeNotGetter",
      trailingCount: 0,
      lastPusherIndex,
      counts,
    };
  }

  if (counts.pusher === 0) {
    return {
      valid: false,
      code: "missingPusher",
      trailingCount: 0,
      lastPusherIndex,
      counts,
    };
  }

  const trailingCount = nodeIds.length - 1 - lastPusherIndex;
  if (trailingCount > 0) {
    return {
      valid: true,
      warning: "trailingNodesAfterPusher",
      trailingCount,
      lastPusherIndex,
      counts,
    };
  }

  return { valid: true, trailingCount: 0, lastPusherIndex, counts };
}
