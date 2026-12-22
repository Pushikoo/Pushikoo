import type {
  AlertRecipient,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
  AuthSession,
  CreateAlertRecipientInput,
  CreateInstanceInput,
  CronSchedule,
  FileRecord,
  FileStatus,
  Flow,
  FlowItem,
  FlowItemStatus,
  FlowRun,
  FlowRunKind,
  FlowRunStatus,
  ManualSendInput,
  Message,
  Page,
  PluginInfo,
  PluginInstance,
  PruneResult,
  SaveCronInput,
  SaveFlowInput,
  SecretAwareConfig,
  Summary,
  SystemSettings,
  UpdateAlertRecipientInput,
} from "./types";
import { createMockApiClient, resolveMockFileUrl } from "./mock/mockClient";
import { createHttpApiClient } from "./httpClient";

/**
 * Centralized API client contract.
 * In Phase 1, this is implemented by an in-memory mock adapter.
 * In Phase 2, swap with an implementation backed by the OpenAPI-generated client
 * without changing any page components.
 */
export interface PushikooApiClient {
  // Auth
  getSession(): Promise<AuthSession | null>;
  loginWithToken(token: string): Promise<AuthSession>;
  loginWithOidc(): Promise<AuthSession>;
  logout(): Promise<void>;

  // Plugins
  listPlugins(): Promise<PluginInfo[]>;
  getPluginConfig(pluginName: string): Promise<SecretAwareConfig>;
  savePluginConfig(
    pluginName: string,
    payload: Record<string, unknown>,
  ): Promise<SecretAwareConfig>;
  deletePlugin(pluginName: string): Promise<void>;

  // Instances
  listInstances(): Promise<PluginInstance[]>;
  createInstance(input: CreateInstanceInput): Promise<PluginInstance>;
  deleteInstance(instanceId: string): Promise<void>;
  getInstanceConfig(instanceId: string): Promise<SecretAwareConfig>;
  saveInstanceConfig(
    instanceId: string,
    payload: Record<string, unknown>,
  ): Promise<{ instance: PluginInstance; config: SecretAwareConfig }>;

  // Flows
  listFlows(): Promise<Flow[]>;
  createFlow(input: SaveFlowInput): Promise<Flow>;
  updateFlow(flowId: string, input: SaveFlowInput): Promise<Flow>;
  deleteFlow(flowId: string): Promise<void>;
  executeFlow(flowId: string, includeNodes?: string[]): Promise<FlowRun>;

  // Crons
  listCrons(): Promise<CronSchedule[]>;
  createCron(input: SaveCronInput): Promise<CronSchedule>;
  updateCron(cronId: string, patch: Partial<SaveCronInput>): Promise<CronSchedule>;
  deleteCron(cronId: string): Promise<void>;

  // Summary
  getSummary(): Promise<Summary>;

  // Executions & FlowItems
  listFlowRuns(params: {
    flow_id?: string;
    status?: FlowRunStatus;
    kind?: FlowRunKind;
    limit: number;
    offset: number;
  }): Promise<Page<FlowRun>>;
  listFlowItems(params: {
    flow_id?: string;
    run_id?: string;
    status?: FlowItemStatus;
    limit: number;
    offset: number;
  }): Promise<Page<FlowItem>>;
  retryFlowItem(itemId: string): Promise<FlowRun>;
  dismissFlowItem(itemId: string): Promise<FlowItem>;
  resendUncertainItem(itemId: string): Promise<FlowItem>;
  manualSend(input: ManualSendInput): Promise<{ run_id: string }>;

  // Messages
  listMessages(params: {
    search?: string;
    getter_instance_id?: string;
    limit: number;
    offset: number;
  }): Promise<Page<Message>>;
  getMessage(messageId: string): Promise<Message>;

  // Files
  listFiles(params: {
    status?: FileStatus;
    search?: string;
    limit: number;
    offset: number;
  }): Promise<Page<FileRecord>>;
  getFile(fileId: string): Promise<FileRecord>;

  // Alerts
  listAlerts(params: {
    status?: AlertStatus;
    severity?: AlertSeverity;
    limit: number;
    offset: number;
  }): Promise<Page<AlertRecord>>;
  resolveAlert(alertId: string): Promise<AlertRecord>;
  retryAlertDelivery(alertId: string, deliveryId: string): Promise<AlertRecord>;
  listAlertRecipients(): Promise<AlertRecipient[]>;
  addAlertRecipient(input: CreateAlertRecipientInput): Promise<AlertRecipient>;
  updateAlertRecipient(
    instanceId: string,
    patch: UpdateAlertRecipientInput,
  ): Promise<AlertRecipient>;
  removeAlertRecipient(instanceId: string): Promise<void>;

  // System
  getSystemSettings(): Promise<SystemSettings>;
  saveSystemSettings(
    patch: Omit<SystemSettings, "capabilities">,
  ): Promise<SystemSettings>;
  pruneExecutions(): Promise<PruneResult>;
}

const API_MODE = import.meta.env.VITE_API_MODE || "http";

let clientInstance: PushikooApiClient | null = null;

export function isMockMode(): boolean {
  return API_MODE === "mock";
}

export function getApiClient(): PushikooApiClient {
  if (!clientInstance) {
    clientInstance = isMockMode()
      ? createMockApiClient()
      : createHttpApiClient(import.meta.env.VITE_API_BASE_URL);
  }
  return clientInstance;
}

/**
 * Resolves a `pushikoo://files/<id>` identifier to a browser-loadable URL.
 */
export function resolveFileUrl(fileId: string): string | null {
  if (isMockMode()) {
    return resolveMockFileUrl(fileId);
  }
  const base = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
  return `${base}/api/v1/files/${encodeURIComponent(fileId)}/content`;
}
