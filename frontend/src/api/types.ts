import type { components } from "./generated/schema";

type Schemas = components["schemas"];

export type JsonSchema = {
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  $ref?: string;
  type?: string | string[];
  title?: string;
  description?: string;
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

// Direct re-exports from OpenAPI-generated schemas
export type PluginRole = Schemas["PluginInfo"]["role"];
export type PluginStatus = Schemas["PluginInfo"]["status"];
export type SecretAwareConfig = Schemas["SecretAwareConfig"];
export type PluginInstance = Schemas["InstanceOut"];
export type ImageDownloadMode = Schemas["FlowOut"]["image_mode"];
export type CronSchedule = Schemas["CronOut"];
export type FlowRunKind = Schemas["FlowRunOut"]["kind"];
export type FileStatus = Schemas["FileOut"]["status"];
export type FileRecord = Schemas["FileOut"];
export type AlertDeliveryStatus = Schemas["AlertDeliveryOut"]["status"];
export type AlertDelivery = Schemas["AlertDeliveryOut"];
export type AlertRecipient = Schemas["AlertRecipientOut"];
export type SystemPolicy = Schemas["SystemPolicy"];
export type HostCapabilities = Schemas["HostCapabilities"];
export type CreateInstanceInput = Schemas["InstanceCreate"];
export type ManualSendInput = {
  pusher_ids: string[];
  message_ids?: string[];
  item_ids?: string[];
};

// Narrowed UI types over looser OpenAPI definitions (adapted in httpClient.ts)
export interface InFlightCall {
  call_id: string;
  instance_id: string;
  instance_identifier?: string;
  operation: string;
  started_at?: string;
  deadline: string;
}

export interface PluginInfo
  extends Omit<
    Schemas["PluginInfo"],
    "in_flight_calls" | "config_schema" | "instance_config_schema"
  > {
  in_flight_calls: InFlightCall[];
  config_schema: JsonSchema;
  instance_config_schema: JsonSchema;
}

export interface Flow extends Omit<Schemas["FlowOut"], "baseline_completed_getter_ids"> {
  baseline_completed_getter_ids: string[];
}

export type FlowRunStatus =
  | "waiting"
  | "running"
  | "completed"
  | "failed"
  | "uncertain"
  | "cancelled";

export type NodeExecutionStatus =
  | "success"
  | "running"
  | "failed"
  | "uncertain"
  | "skipped"
  | "baseline";

export interface NodeExecution extends Omit<Schemas["NodeExecutionOut"], "status"> {
  status: NodeExecutionStatus;
}

export interface MessageAuthor {
  id: string;
  name: string;
}

export interface Message extends Omit<Schemas["MessageOut"], "author"> {
  author: MessageAuthor | null;
}

export type FlowItemStatus =
  | "pending"
  | "done"
  | "dropped"
  | "failed"
  | "uncertain"
  | "dismissed"
  | "retried";

export interface NodeSnapshot extends Omit<Schemas["NodeSnapshotOut"], "status"> {
  status: "ok" | "dropped" | "failed" | "uncertain";
}

export interface FlowItem extends Omit<Schemas["FlowItemOut"], "status" | "snapshots"> {
  status: FlowItemStatus;
  snapshots: NodeSnapshot[];
}

export interface FlowRun
  extends Omit<
    Schemas["FlowRunOut"],
    "status" | "node_executions" | "item_counts"
  > {
  status: FlowRunStatus;
  node_executions: NodeExecution[];
  item_counts: Partial<Record<FlowItemStatus, number>>;
}

export type AlertKind =
  | "action_required"
  | "duplicate_instance"
  | "plugin_offline"
  | "image_degraded"
  | "push_uncertain"
  | "fetch_failed"
  | "config_invalid";

export interface AlertRecord extends Omit<Schemas["AlertOut"], "kind" | "deliveries"> {
  kind: AlertKind;
  deliveries: AlertDelivery[];
}

export interface SystemSettings
  extends Omit<Schemas["SystemSettingsOut"], "proxy" | "capabilities"> {
  proxy: {
    http_proxy: string;
    https_proxy: string;
    no_proxy: string;
  };
  capabilities: HostCapabilities;
}

export interface AuthSession {
  token: string;
  user: {
    id: string;
    name: string;
    method: "oidc" | "token";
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
