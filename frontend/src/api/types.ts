import type { components } from "./generated/schema";

type Schemas = components["schemas"];

export type JsonSchema = {
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  $ref?: string;
  type?: string | string[];
  title?: string;
  description?: string;
  "x-i18n"?: Record<string, { title?: string; description?: string }>;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  format?: string;
  writeOnly?: boolean;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
};

// Direct re-exports from OpenAPI-generated schemas (single source of truth)
export type PluginRole = Schemas["PluginInfo"]["role"];
export type PluginStatus = Schemas["PluginInfo"]["status"];
export type InFlightCall = Schemas["InFlightCall"];
export type SecretAwareConfig = Schemas["SecretAwareConfig"];
export type PluginInstance = Schemas["InstanceOut"];
export type SavedInstance = Schemas["SavedInstance"];
export type ImageDownloadMode = Schemas["FlowOut"]["image_mode"];
export type CronSchedule = Schemas["CronOut"];
export type FlowRunKind = Schemas["FlowRunOut"]["kind"];
export type FlowRunStatus = Schemas["FlowRunOut"]["status"];
export type NodeExecutionStatus = Schemas["NodeExecutionOut"]["status"];
export type NodeExecution = Schemas["NodeExecutionOut"];
export type FlowItemStatus = Schemas["FlowItemOut"]["status"];
export type NodeSnapshotStatus = Schemas["NodeSnapshotOut"]["status"];
export type NodeSnapshot = Schemas["NodeSnapshotOut"];
export type PushDeliveryStatus = Schemas["PushDeliveryOut"]["status"];
export type PushDelivery = Schemas["PushDeliveryOut"];
export type FlowItem = Schemas["FlowItemOut"];
export type MessageAuthor = Schemas["MessageAuthor"];
export type Message = Schemas["MessageOut"];
export type FileStatus = Schemas["FileOut"]["status"];
export type FileRecord = Schemas["FileOut"];
export interface Page<T> {
  items: T[];
  total: number;
}

export interface PaginationParams {
  limit: number;
  offset: number;
}

export type Summary = Schemas["SummaryOut"];

export type AlertKind = Schemas["AlertOut"]["kind"];
export type AlertSeverity = Schemas["AlertOut"]["severity"];
export type AlertStatus = Schemas["AlertOut"]["status"];
export type AlertStage = Schemas["AlertDeliveryOut"]["stage"];
export type AlertDeliveryStatus = Schemas["AlertDeliveryOut"]["status"];
export type AlertDelivery = Schemas["AlertDeliveryOut"];
export type AlertRecord = Schemas["AlertOut"];
export type AlertRecipient = Schemas["AlertRecipientOut"];
export type AlertRecipientMinSeverity = Schemas["AlertRecipientOut"]["min_severity"];
export type CreateAlertRecipientInput = Schemas["AlertRecipientCreate"];
export type UpdateAlertRecipientInput = Schemas["AlertRecipientUpdate"];
export type SystemPolicy = Schemas["SystemPolicy"];
export type HostCapabilities = Schemas["HostCapabilities"];
export type PruneResult = Schemas["PruneOut"];
export type SessionUser = Schemas["SessionUser"];
export type AuthSession = Schemas["AuthSessionOut"];
export type CreateInstanceInput = Schemas["InstanceCreate"];

export type ManualSendInput = {
  pusher_ids: string[];
  message_ids?: string[];
  item_ids?: string[];
};

// Minimal UI-facing refinements over generic OpenAPI record shapes
export interface PluginInfo
  extends Omit<
    Schemas["PluginInfo"],
    "config_schema" | "instance_config_schema"
  > {
  config_schema: JsonSchema | null;
  instance_config_schema: JsonSchema | null;
}

export interface Flow
  extends Omit<Schemas["FlowOut"], "baseline_completed_getter_ids"> {
  baseline_completed_getter_ids: string[];
}

export interface FlowRun extends Omit<Schemas["FlowRunOut"], "item_counts"> {
  item_counts: Partial<Record<FlowItemStatus, number>>;
}

export interface SystemSettings
  extends Omit<Schemas["SystemSettingsOut"], "proxy"> {
  proxy: {
    http_proxy: string;
    https_proxy: string;
    no_proxy: string;
  };
}

export interface SaveFlowInput {
  name: string;
  nodes: string[];
  image_mode: ImageDownloadMode;
}

export interface SaveCronInput {
  flow_id: string;
  expression: string;
  enabled: boolean;
}
