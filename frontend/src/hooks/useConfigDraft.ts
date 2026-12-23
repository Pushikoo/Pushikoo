import { useCallback, useState } from "react";
import { deepEquals } from "@rjsf/utils";
import { deepClone } from "@/lib/utils";

interface DraftState {
  targetId: string | null;
  session: number;
  formRev: number;
  initialized: boolean;
  dirty: boolean;
  syncedData: Record<string, unknown> | undefined;
  draft: unknown;
}

const INITIAL_STATE: DraftState = {
  targetId: null,
  session: 0,
  formRev: 0,
  initialized: false,
  dirty: false,
  syncedData: undefined,
  draft: undefined,
};

/**
 * Manages a config dialog's form draft across async loads, background refetches,
 * reopen cycles, and target switches:
 * - Waits until server data populates the draft before mounting the form (so
 *   RJSF's `ObjectField` initializes `additionalPropertyOrder` with existing keys).
 * - Within a single open session, background refetches never overwrite or remount
 *   the form once the user has edited; clean drafts stay mounted when content is
 *   unchanged and remount cleanly when server content changes.
 * - Closing/reopening or switching targets discards any unsaved draft.
 */
export function useConfigDraft(
  targetId: string | null,
  data: Record<string, unknown> | undefined,
) {
  const [state, setState] = useState<DraftState>(INITIAL_STATE);

  let current = state;

  if (targetId !== state.targetId) {
    const nextSession = state.session + 1;
    current =
      targetId !== null && data !== undefined
        ? {
            targetId,
            session: nextSession,
            formRev: 0,
            initialized: true,
            dirty: false,
            syncedData: data,
            draft: deepClone(data),
          }
        : {
            targetId,
            session: nextSession,
            formRev: 0,
            initialized: false,
            dirty: false,
            syncedData: undefined,
            draft: undefined,
          };
    setState(current);
  } else if (targetId !== null && data !== undefined) {
    if (!state.initialized) {
      current = {
        ...state,
        initialized: true,
        dirty: false,
        syncedData: data,
        draft: deepClone(data),
      };
      setState(current);
    } else if (!state.dirty && data !== state.syncedData) {
      const changed = !deepEquals(data, state.syncedData);
      current = changed
        ? {
            ...state,
            formRev: state.formRev + 1,
            syncedData: data,
            draft: deepClone(data),
          }
        : {
            ...state,
            syncedData: data,
          };
      setState(current);
    }
  }

  const setDraft = useCallback((next: unknown) => {
    setState((prev) => {
      if (prev.targetId === null || !prev.initialized) return prev;
      const nextDirty = prev.dirty || !deepEquals(next, prev.syncedData);
      return {
        ...prev,
        dirty: nextDirty,
        draft: next,
      };
    });
  }, []);

  const isReady = targetId !== null && current.initialized;
  const formKey = isReady
    ? `${current.session}:${targetId}:${current.formRev}`
    : null;

  return {
    draft: isReady ? current.draft : undefined,
    setDraft,
    formKey,
    isReady,
    isDirty: isReady && current.dirty,
  };
}
