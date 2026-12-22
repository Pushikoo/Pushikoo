import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { getApiClient } from "./client";
import type {
  AlertSeverity,
  AlertStatus,
  CreateAlertRecipientInput,
  CreateInstanceInput,
  FileStatus,
  FlowItemStatus,
  FlowRunKind,
  FlowRunStatus,
  ManualSendInput,
  SaveCronInput,
  SaveFlowInput,
  SystemSettings,
  UpdateAlertRecipientInput,
} from "./types";

export const queryKeys = {
  session: ["auth", "session"] as const,
  summary: ["summary"] as const,
  plugins: ["plugins"] as const,
  pluginConfig: (name: string) => ["plugins", name, "config"] as const,
  instances: ["instances"] as const,
  instanceConfig: (id: string) => ["instances", id, "config"] as const,
  flows: ["flows"] as const,
  crons: ["crons"] as const,
  flowRuns: (params: {
    flow_id?: string;
    status?: FlowRunStatus;
    kind?: FlowRunKind;
    limit: number;
    offset: number;
  }) => ["flowRuns", params] as const,
  flowItems: (params: {
    flow_id?: string;
    run_id?: string;
    status?: FlowItemStatus;
    limit: number;
    offset: number;
  }) => ["flowItems", params] as const,
  messages: (params: {
    search?: string;
    getter_instance_id?: string;
    limit: number;
    offset: number;
  }) => ["messages", params] as const,
  message: (id: string) => ["messages", id] as const,
  files: (params: {
    status?: FileStatus;
    search?: string;
    limit: number;
    offset: number;
  }) => ["files", params] as const,
  file: (id: string) => ["files", id] as const,
  alerts: (params: {
    status?: AlertStatus;
    severity?: AlertSeverity;
    limit: number;
    offset: number;
  }) => ["alerts", params] as const,
  alertRecipients: ["alertRecipients"] as const,
  system: ["system"] as const,
};

// Auth
export function useSessionQuery() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: () => getApiClient().getSession(),
    staleTime: 60_000,
  });
}

export function useTokenLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => getApiClient().loginWithToken(token),
    onSuccess: (session) => {
      qc.setQueryData(queryKeys.session, session);
    },
  });
}

export function useOidcLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => getApiClient().loginWithOidc(),
    onSuccess: (session) => {
      qc.setQueryData(queryKeys.session, session);
    },
  });
}

export function useLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => getApiClient().logout(),
    onSuccess: () => {
      qc.setQueryData(queryKeys.session, null);
    },
  });
}

// Plugins
export function usePluginsQuery() {
  return useQuery({
    queryKey: queryKeys.plugins,
    queryFn: () => getApiClient().listPlugins(),
  });
}

export function usePluginConfigQuery(pluginName: string | null) {
  return useQuery({
    queryKey: queryKeys.pluginConfig(pluginName ?? ""),
    queryFn: () => getApiClient().getPluginConfig(pluginName!),
    enabled: Boolean(pluginName),
  });
}

export function useSavePluginConfigMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      pluginName,
      payload,
    }: {
      pluginName: string;
      payload: Record<string, unknown>;
    }) => getApiClient().savePluginConfig(pluginName, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({
        queryKey: queryKeys.pluginConfig(vars.pluginName),
      });
      void qc.invalidateQueries({ queryKey: queryKeys.plugins });
    },
  });
}

export function useDeletePluginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pluginName: string) => getApiClient().deletePlugin(pluginName),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins });
      void qc.invalidateQueries({ queryKey: queryKeys.instances });
      void qc.invalidateQueries({ queryKey: queryKeys.alertRecipients });
    },
  });
}

// Instances
export function useInstancesQuery() {
  return useQuery({
    queryKey: queryKeys.instances,
    queryFn: () => getApiClient().listInstances(),
  });
}

export function useCreateInstanceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInstanceInput) =>
      getApiClient().createInstance(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.instances });
      void qc.invalidateQueries({ queryKey: queryKeys.plugins });
    },
  });
}

export function useDeleteInstanceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (instanceId: string) =>
      getApiClient().deleteInstance(instanceId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.instances });
      void qc.invalidateQueries({ queryKey: queryKeys.plugins });
      void qc.invalidateQueries({ queryKey: queryKeys.alertRecipients });
    },
  });
}

export function useInstanceConfigQuery(instanceId: string | null) {
  return useQuery({
    queryKey: queryKeys.instanceConfig(instanceId ?? ""),
    queryFn: () => getApiClient().getInstanceConfig(instanceId!),
    enabled: Boolean(instanceId),
  });
}

export function useSaveInstanceConfigMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      instanceId,
      payload,
    }: {
      instanceId: string;
      payload: Record<string, unknown>;
    }) => getApiClient().saveInstanceConfig(instanceId, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({
        queryKey: queryKeys.instanceConfig(vars.instanceId),
      });
      void qc.invalidateQueries({ queryKey: queryKeys.instances });
    },
  });
}

// Flows
export function useFlowsQuery() {
  return useQuery({
    queryKey: queryKeys.flows,
    queryFn: () => getApiClient().listFlows(),
  });
}

export function useCreateFlowMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveFlowInput) => getApiClient().createFlow(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.flows });
    },
  });
}

export function useUpdateFlowMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ flowId, input }: { flowId: string; input: SaveFlowInput }) =>
      getApiClient().updateFlow(flowId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.flows });
    },
  });
}

export function useDeleteFlowMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (flowId: string) => getApiClient().deleteFlow(flowId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.flows });
      void qc.invalidateQueries({ queryKey: queryKeys.crons });
    },
  });
}

export function useExecuteFlowMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      flowId,
      includeNodes,
    }: {
      flowId: string;
      includeNodes?: string[];
    }) => getApiClient().executeFlow(flowId, includeNodes),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowRuns"] });
    },
  });
}

// Crons
export function useCronsQuery() {
  return useQuery({
    queryKey: queryKeys.crons,
    queryFn: () => getApiClient().listCrons(),
  });
}

export function useCreateCronMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveCronInput) => getApiClient().createCron(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.crons });
    },
  });
}

export function useUpdateCronMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      cronId,
      patch,
    }: {
      cronId: string;
      patch: Partial<SaveCronInput>;
    }) => getApiClient().updateCron(cronId, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.crons });
    },
  });
}

export function useDeleteCronMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cronId: string) => getApiClient().deleteCron(cronId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.crons });
    },
  });
}

// Summary
export function useSummaryQuery() {
  return useQuery({
    queryKey: queryKeys.summary,
    queryFn: () => getApiClient().getSummary(),
  });
}

// Executions & FlowItems
export function useFlowRunsQuery(params: {
  flow_id?: string;
  status?: FlowRunStatus;
  kind?: FlowRunKind;
  limit: number;
  offset: number;
}) {
  return useQuery({
    queryKey: queryKeys.flowRuns(params),
    queryFn: () => getApiClient().listFlowRuns(params),
    placeholderData: keepPreviousData,
  });
}

export function useFlowItemsQuery(
  params: {
    flow_id?: string;
    run_id?: string;
    status?: FlowItemStatus;
    limit: number;
    offset: number;
  },
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.flowItems(params),
    queryFn: () => getApiClient().listFlowItems(params),
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });
}

export function useRetryFlowItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => getApiClient().retryFlowItem(itemId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowRuns"] });
      void qc.invalidateQueries({ queryKey: ["flowItems"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

export function useDismissFlowItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => getApiClient().dismissFlowItem(itemId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowItems"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

export function useResendUncertainItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => getApiClient().resendUncertainItem(itemId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowItems"] });
      void qc.invalidateQueries({ queryKey: ["flowRuns"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

export function useManualSendMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ManualSendInput) => getApiClient().manualSend(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowRuns"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

// Messages
export function useMessagesQuery(params: {
  search?: string;
  getter_instance_id?: string;
  limit: number;
  offset: number;
}) {
  return useQuery({
    queryKey: queryKeys.messages(params),
    queryFn: () => getApiClient().listMessages(params),
    placeholderData: keepPreviousData,
  });
}

export function useMessageQuery(messageId: string | null) {
  return useQuery({
    queryKey: queryKeys.message(messageId ?? ""),
    queryFn: () => getApiClient().getMessage(messageId!),
    enabled: Boolean(messageId),
  });
}

// Files
export function useFilesQuery(params: {
  status?: FileStatus;
  search?: string;
  limit: number;
  offset: number;
}) {
  return useQuery({
    queryKey: queryKeys.files(params),
    queryFn: () => getApiClient().listFiles(params),
    placeholderData: keepPreviousData,
  });
}

// Alerts
export function useAlertsQuery(params: {
  status?: AlertStatus;
  severity?: AlertSeverity;
  limit: number;
  offset: number;
}) {
  return useQuery({
    queryKey: queryKeys.alerts(params),
    queryFn: () => getApiClient().listAlerts(params),
    placeholderData: keepPreviousData,
  });
}

export function useResolveAlertMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (alertId: string) => getApiClient().resolveAlert(alertId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["alerts"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

export function useRetryAlertDeliveryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      alertId,
      deliveryId,
    }: {
      alertId: string;
      deliveryId: string;
    }) => getApiClient().retryAlertDelivery(alertId, deliveryId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["alerts"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

export function useAlertRecipientsQuery() {
  return useQuery({
    queryKey: queryKeys.alertRecipients,
    queryFn: () => getApiClient().listAlertRecipients(),
  });
}

export function useAddAlertRecipientMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAlertRecipientInput) =>
      getApiClient().addAlertRecipient(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.alertRecipients });
    },
  });
}

export function useUpdateAlertRecipientMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      instanceId,
      patch,
    }: {
      instanceId: string;
      patch: UpdateAlertRecipientInput;
    }) => getApiClient().updateAlertRecipient(instanceId, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.alertRecipients });
    },
  });
}

export function useRemoveAlertRecipientMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (instanceId: string) =>
      getApiClient().removeAlertRecipient(instanceId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.alertRecipients });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}

// System
export function useSystemSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.system,
    queryFn: () => getApiClient().getSystemSettings(),
  });
}

export function useSaveSystemSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Omit<SystemSettings, "capabilities">) =>
      getApiClient().saveSystemSettings(patch),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.system, data);
      void qc.invalidateQueries({ queryKey: queryKeys.crons });
    },
  });
}

export function usePruneExecutionsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => getApiClient().pruneExecutions(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flowRuns"] });
      void qc.invalidateQueries({ queryKey: ["flowItems"] });
      void qc.invalidateQueries({ queryKey: ["alerts"] });
      void qc.invalidateQueries({ queryKey: queryKeys.summary });
    },
  });
}
