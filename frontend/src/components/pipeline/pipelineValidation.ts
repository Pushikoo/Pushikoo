import type { PluginInstance, PluginRole } from "@/api/types";

export const ROLE_ORDER: Record<PluginRole, number> = {
  getter: 0,
  processer: 1,
  pusher: 2,
};

export type PipelineValidationCode =
  | "empty"
  | "missingGetter"
  | "missingPusher"
  | "invalidOrder"
  | "unknownInstance";

export interface PipelineValidationResult {
  valid: boolean;
  code?: PipelineValidationCode;
  unknownId?: string;
  counts: {
    getter: number;
    processer: number;
    pusher: number;
  };
}

/**
 * Validates that a pipeline follows the strict role order from design.md §7:
 * one or more getters -> zero or more processers -> one or more pushers.
 */
export function validatePipelineOrder(
  nodeIds: string[],
  instanceMap: Record<string, Pick<PluginInstance, "id" | "plugin_role">>,
): PipelineValidationResult {
  const counts = { getter: 0, processer: 0, pusher: 0 };

  if (nodeIds.length === 0) {
    return { valid: false, code: "empty", counts };
  }

  let maxRoleSeen = -1;
  let orderInvalid = false;

  for (const id of nodeIds) {
    const inst = instanceMap[id];
    if (!inst) {
      return { valid: false, code: "unknownInstance", unknownId: id, counts };
    }
    const rank = ROLE_ORDER[inst.plugin_role];
    if (rank < maxRoleSeen) {
      orderInvalid = true;
    }
    maxRoleSeen = Math.max(maxRoleSeen, rank);
    counts[inst.plugin_role] += 1;
  }

  if (orderInvalid) {
    return { valid: false, code: "invalidOrder", counts };
  }
  if (counts.getter === 0) {
    return { valid: false, code: "missingGetter", counts };
  }
  if (counts.pusher === 0) {
    return { valid: false, code: "missingPusher", counts };
  }

  return { valid: true, counts };
}
