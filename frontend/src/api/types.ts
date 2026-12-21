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

export type PluginRole = "getter" | "processer" | "pusher";
export type PluginStatus = "online" | "offline" | "unknown" | "incompatible";

export interface InFlightCall {
  call_id: string;
  instance_id: string;
  instance_identifier: string;
  operation: string;
  started_at: string;
  deadline: string;
}

export interface PluginInfo {
  name: string;
  version: string;
  protocol: number;
  host_protocol: number;
  role: PluginRole;
  status: PluginStatus;
  url: string;
  nonce: string;
  has_ui: boolean;
  ui_url: string | null;
  default_timeout_seconds: number;
  last_heartbeat_at: string | null;
  in_flight_calls: InFlightCall[];
  duplicate_instance: boolean;
  instance_count: number;
  config_schema: JsonSchema;
  instance_config_schema: JsonSchema;
  registered_at: string;
}

/**
 * Config payload returned by the host API.
 * writeOnly fields are omitted from `data`; their dot-paths are listed in `set_secret_paths`.
 */
export interface SecretAwareConfig {
  data: Record<string, unknown>;
  set_secret_paths: string[];
  schema_errors: string[];
}

export interface PluginInstance {
  id: string;
  plugin_name: string;
  plugin_role: PluginRole;
  identifier: string;
  needs_config_fix: boolean;
  config_errors: string[];
  has_ui: boolean;
  ui_url: string | null;
  created_at: string;
  updated_at: string;
}

export type ImageDownloadMode = "degrade" | "strict";

export interface Flow {
  id: string;
  name: string;
  nodes: string[]; // ordered instance IDs
  image_mode: ImageDownloadMode;
  baseline_completed_getter_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface CronSchedule {
  id: string;
  flow_id: string;
  expression: string;
  enabled: boolean;
  timezone: string;
  last_run_at: string | null;
  created_at: string;
}

export type FlowRunKind = "scheduled" | "manual" | "retry";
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

export interface NodeExecution {
  id: string;
  node_index: number;
  instance_id: string;
  instance_label: string;
  role: PluginRole;
  status: NodeExecutionStatus;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  items_in: number;
  items_out: number;
  message: string | null;
  error_message: string | null;
  retryable?: boolean;
}

export interface MessageAuthor {
  id: string;
  name: string;
}

export interface Message {
  id: string;
  source_id: string;
  covers: string[];
  getter_plugin: string;
  getter_instance_id: string;
  getter_instance_label: string;
  ts: string;
  title: string | null;
  author: MessageAuthor | null;
  urls: string[];
  body: string; // pushikoo-md-1 with pushikoo://files/<id>
  extra: Record<string, unknown>;
  created_at: string;
}

export type FlowItemStatus =
  | "pending"
  | "done"
  | "dropped"
  | "failed"
  | "uncertain"
  | "dismissed"
  | "retried";

export interface NodeSnapshot {
  node_index: number;
  instance_id: string;
  instance_label: string;
  role: PluginRole;
  status: "ok" | "dropped" | "failed" | "uncertain";
  recorded_at: string;
  duration_ms: number;
  title: string | null;
  body: string | null;
  reason?: string | null;
  error?: string | null;
}

export interface FlowItem {
  id: string;
  run_id: string;
  flow_id: string;
  message_id: string | null;
  preview_title: string;
  preview_excerpt: string;
  status: FlowItemStatus;
  current_node_id: string | null;
  current_node_label: string | null;
  last_error: string | null;
  retryable: boolean;
  retried_by_run_id: string | null;
  snapshots: NodeSnapshot[];
  created_at: string;
  updated_at: string;
}

export interface FlowRun {
  id: string;
  flow_id: string;
  flow_name: string;
  kind: FlowRunKind;
  status: FlowRunStatus;
  parent_run_id: string | null;
  is_baseline: boolean;
  node_executions: NodeExecution[];
  item_counts: Partial<Record<FlowItemStatus, number>>;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  created_at: string;
}

export type FileStatus = "pending" | "attached";

export interface FileRecord {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  blob_sha256: string;
  status: FileStatus;
  call_id: string | null;
  ref_count: number;
  preview_url: string;
  public_url: string | null;
  created_at: string;
}

export type AlertKind =
  | "action_required"
  | "duplicate_instance"
  | "plugin_offline"
  | "image_degraded"
  | "push_uncertain"
  | "fetch_failed"
  | "config_invalid";

export type AlertDeliveryStatus = "pending" | "sent" | "failed";

export interface AlertDelivery {
  id: string;
  recipient_instance_id: string;
  recipient_label: string;
  status: AlertDeliveryStatus;
  attempts: number;
  next_retry_at: string | null;
  sent_at: string | null;
  last_error: string | null;
}

export interface AlertRecord {
  id: string;
  kind: AlertKind;
  title: string;
  message: string;
  plugin_name: string | null;
  instance_id: string | null;
  action_url: string | null;
  created_at: string;
  deliveries: AlertDelivery[];
}

export interface AlertRecipient {
  instance_id: string;
  plugin_name: string;
  identifier: string;
  added_at: string;
}

export interface SystemPolicy {
  article_max_days: number;
  getter_list_retry_delays: number[];
  getter_fetch_retries: number;
  run_on_startup: boolean;
  flow_timeout_seconds: number;
  warning_retry_max_hours: number;
}

export interface HostCapabilities {
  host_version: string;
  protocol: number;
  host_boot_id: string;
  markdown: string;
  max_upload_bytes: number;
  public_url_enabled: boolean;
  ui_proxy_enabled: boolean;
}

export interface SystemSettings {
  proxy: {
    http_proxy: string;
    https_proxy: string;
    no_proxy: string;
  };
  policy: SystemPolicy;
  timezone: string;
  public_base_url: string;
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

export interface CreateInstanceInput {
  plugin_name: string;
  identifier: string;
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

export interface ManualSendInput {
  pusher_ids: string[];
  message_ids?: string[];
  item_ids?: string[];
}
