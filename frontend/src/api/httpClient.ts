import createClient from "openapi-fetch";
import type { components, paths } from "./generated/schema";
import type { PushikooApiClient } from "./client";
import { ApiError, extractApiError, notifyUnauthorized } from "./errors";
import type {
  AlertDelivery,
  AlertKind,
  AlertRecord,
  AuthSession,
  Flow,
  FlowItem,
  FlowItemStatus,
  FlowRun,
  FlowRunStatus,
  HostCapabilities,
  InFlightCall,
  JsonSchema,
  Message,
  MessageAuthor,
  NodeExecution,
  NodeExecutionStatus,
  NodeSnapshot,
  PluginInfo,
  PluginInstance,
  SecretAwareConfig,
  SystemSettings,
} from "./types";

type Schemas = components["schemas"];

function normalizeBaseUrl(raw?: string): string {
  return (raw || "").replace(/\/$/, "");
}

function adaptPlugin(raw: Schemas["PluginInfo"]): PluginInfo {
  const calls: InFlightCall[] = (raw.in_flight_calls ?? []).map((item) => {
    const c = item as Record<string, unknown>;
    return {
      call_id: String(c.call_id ?? ""),
      instance_id: String(c.instance_id ?? ""),
      instance_identifier:
        typeof c.instance_identifier === "string"
          ? c.instance_identifier
          : undefined,
      operation: String(c.operation ?? ""),
      started_at: typeof c.started_at === "string" ? c.started_at : undefined,
      deadline: String(c.deadline ?? ""),
    };
  });
  return {
    ...raw,
    ui_url: raw.ui_url ?? (raw.has_ui ? `/plugins/${raw.name}/ui/` : null),
    in_flight_calls: calls,
    config_schema: (raw.config_schema ?? {}) as JsonSchema,
    instance_config_schema: (raw.instance_config_schema ?? {}) as JsonSchema,
  };
}

function adaptInstance(raw: Schemas["InstanceOut"]): PluginInstance {
  return {
    ...raw,
    ui_url:
      raw.ui_url ??
      (raw.has_ui ? `/plugins/${raw.plugin_name}/ui/instances/${raw.id}/` : null),
  };
}

function adaptFlow(raw: Schemas["FlowOut"]): Flow {
  return {
    ...raw,
    baseline_completed_getter_ids: raw.baseline_completed_getter_ids ?? [],
  };
}

function adaptNodeExecution(raw: Schemas["NodeExecutionOut"]): NodeExecution {
  return {
    ...raw,
    status: raw.status as NodeExecutionStatus,
  };
}

function adaptSnapshot(raw: Schemas["NodeSnapshotOut"]): NodeSnapshot {
  return {
    ...raw,
    status: raw.status as NodeSnapshot["status"],
  };
}

function adaptFlowItem(raw: Schemas["FlowItemOut"]): FlowItem {
  return {
    ...raw,
    status: raw.status as FlowItemStatus,
    snapshots: (raw.snapshots ?? []).map(adaptSnapshot),
  };
}

function adaptFlowRun(raw: Schemas["FlowRunOut"]): FlowRun {
  return {
    ...raw,
    status: raw.status as FlowRunStatus,
    node_executions: (raw.node_executions ?? []).map(adaptNodeExecution),
    item_counts: (raw.item_counts ?? {}) as Partial<Record<FlowItemStatus, number>>,
  };
}

function adaptMessage(raw: Schemas["MessageOut"]): Message {
  let author: MessageAuthor | null = null;
  if (raw.author && typeof raw.author === "object") {
    const a = raw.author as Record<string, unknown>;
    if (typeof a.name === "string" || typeof a.id === "string") {
      author = {
        id: String(a.id ?? ""),
        name: String(a.name ?? a.id ?? ""),
      };
    }
  }
  return {
    ...raw,
    author,
  };
}

function adaptAlert(raw: Schemas["AlertOut"]): AlertRecord {
  return {
    ...raw,
    kind: raw.kind as AlertKind,
    deliveries: (raw.deliveries ?? []) as AlertDelivery[],
  };
}

function adaptSession(raw: Schemas["AuthSessionOut"]): AuthSession {
  return {
    token: raw.token,
    user: {
      id: raw.user.id ?? "admin",
      name: raw.user.name ?? raw.user.id ?? "Admin",
      method: raw.user.method === "oidc" ? "oidc" : "token",
    },
  };
}

function adaptSystemSettings(raw: Schemas["SystemSettingsOut"]): SystemSettings {
  const caps = (raw.capabilities ?? {}) as Record<string, unknown>;
  const capabilities: HostCapabilities = {
    host_version: String(caps.host_version ?? "unknown"),
    protocol: (caps.protocol === 1 ? 1 : 1),
    host_boot_id: String(caps.host_boot_id ?? "unknown"),
    markdown: "pushikoo-md-1",
    max_upload_bytes:
      typeof caps.max_upload_bytes === "number" ? caps.max_upload_bytes : 52_428_800,
    public_url_enabled: Boolean(caps.public_url_enabled),
    ui_proxy_enabled: Boolean(caps.ui_proxy_enabled),
  };
  return {
    proxy: {
      http_proxy: raw.proxy.http_proxy ?? "",
      https_proxy: raw.proxy.https_proxy ?? "",
      no_proxy: raw.proxy.no_proxy ?? "",
    },
    policy: raw.policy,
    timezone: raw.timezone,
    public_base_url: raw.public_base_url,
    push_dry_run: raw.push_dry_run,
    capabilities,
  };
}

export function createHttpApiClient(rawBaseUrl?: string): PushikooApiClient {
  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  const client = createClient<paths>({
    baseUrl,
    credentials: "include",
  });

  function handleError(
    status: number,
    errorBody: unknown,
    options?: { skipAuthRedirect?: boolean },
  ): never {
    if (status === 401 && !options?.skipAuthRedirect) {
      notifyUnauthorized();
    }
    throw extractApiError(status, errorBody);
  }

  function unwrap<T>(
    result: { data?: T; error?: unknown; response: Response },
    options?: { skipAuthRedirect?: boolean },
  ): T {
    if (!result.response.ok || result.error !== undefined) {
      handleError(result.response.status, result.error, options);
    }
    return result.data as T;
  }

  return {
    // Auth
    async getSession() {
      const res = await client.GET("/api/v1/auth/session");
      if (res.response.status === 401) return null;
      const data = unwrap(res, { skipAuthRedirect: true });
      return data ? adaptSession(data) : null;
    },

    async loginWithToken(token) {
      const res = await client.POST("/api/v1/auth/token", {
        body: { token },
      });
      const data = unwrap(res, { skipAuthRedirect: true });
      return adaptSession(data);
    },

    async loginWithOidc() {
      // Redirects browser to backend OIDC login endpoint; resolves only on unexpected return.
      const redirect = `${window.location.pathname}${window.location.search}`;
      const safeRedirect = redirect.startsWith("/login") ? "/" : redirect;
      const query = new URLSearchParams({ redirect: safeRedirect }).toString();
      window.location.href = `${baseUrl}/api/v1/auth/oidc/login?${query}`;
      return new Promise<AuthSession>(() => {});
    },

    async logout() {
      const res = await client.POST("/api/v1/auth/logout");
      if (!res.response.ok && res.response.status !== 401) {
        handleError(res.response.status, res.error, { skipAuthRedirect: true });
      }
    },

    // Plugins
    async listPlugins() {
      const data = unwrap(await client.GET("/api/v1/plugins"));
      return data.map(adaptPlugin);
    },

    async getPluginConfig(pluginName) {
      return unwrap(
        await client.GET("/api/v1/plugins/{plugin_name}/config", {
          params: { path: { plugin_name: pluginName } },
        }),
      );
    },

    async savePluginConfig(pluginName, payload) {
      return unwrap(
        await client.PUT("/api/v1/plugins/{plugin_name}/config", {
          params: { path: { plugin_name: pluginName } },
          body: payload,
        }),
      );
    },

    async deletePlugin(pluginName) {
      const res = await client.DELETE("/api/v1/plugins/{plugin_name}", {
        params: { path: { plugin_name: pluginName } },
      });
      if (!res.response.ok) handleError(res.response.status, res.error);
    },

    // Instances
    async listInstances() {
      const data = unwrap(await client.GET("/api/v1/instances"));
      return data.map(adaptInstance);
    },

    async createInstance(input) {
      const data = unwrap(
        await client.POST("/api/v1/instances", { body: input }),
      );
      return adaptInstance(data);
    },

    async deleteInstance(instanceId) {
      const res = await client.DELETE("/api/v1/instances/{instance_id}", {
        params: { path: { instance_id: instanceId } },
      });
      if (!res.response.ok) handleError(res.response.status, res.error);
    },

    async getInstanceConfig(instanceId) {
      return unwrap(
        await client.GET("/api/v1/instances/{instance_id}/config", {
          params: { path: { instance_id: instanceId } },
        }),
      );
    },

    async saveInstanceConfig(instanceId, payload) {
      const data = unwrap(
        await client.PUT("/api/v1/instances/{instance_id}/config", {
          params: { path: { instance_id: instanceId } },
          body: payload,
        }),
      );
      const record = data as Record<string, unknown>;
      if (!record || !record.instance || !record.config) {
        throw new ApiError(500, "Unexpected response from saveInstanceConfig");
      }
      return {
        instance: adaptInstance(record.instance as Schemas["InstanceOut"]),
        config: record.config as SecretAwareConfig,
      };
    },

    // Flows
    async listFlows() {
      const data = unwrap(await client.GET("/api/v1/flows"));
      return data.map(adaptFlow);
    },

    async createFlow(input) {
      const data = unwrap(await client.POST("/api/v1/flows", { body: input }));
      return adaptFlow(data);
    },

    async updateFlow(flowId, input) {
      const data = unwrap(
        await client.PUT("/api/v1/flows/{flow_id}", {
          params: { path: { flow_id: flowId } },
          body: input,
        }),
      );
      return adaptFlow(data);
    },

    async deleteFlow(flowId) {
      const res = await client.DELETE("/api/v1/flows/{flow_id}", {
        params: { path: { flow_id: flowId } },
      });
      if (!res.response.ok) handleError(res.response.status, res.error);
    },

    async executeFlow(flowId, includeNodes) {
      const data = unwrap(
        await client.POST("/api/v1/flows/{flow_id}/execute", {
          params: { path: { flow_id: flowId } },
          body: includeNodes ? { include_nodes: includeNodes } : undefined,
        }),
      );
      return adaptFlowRun(data);
    },

    // Crons
    async listCrons() {
      return unwrap(await client.GET("/api/v1/crons"));
    },

    async createCron(input) {
      return unwrap(await client.POST("/api/v1/crons", { body: input }));
    },

    async updateCron(cronId, patch) {
      return unwrap(
        await client.PATCH("/api/v1/crons/{cron_id}", {
          params: { path: { cron_id: cronId } },
          body: {
            expression: patch.expression,
            enabled: patch.enabled,
          },
        }),
      );
    },

    async deleteCron(cronId) {
      const res = await client.DELETE("/api/v1/crons/{cron_id}", {
        params: { path: { cron_id: cronId } },
      });
      if (!res.response.ok) handleError(res.response.status, res.error);
    },

    // Executions & FlowItems
    async listFlowRuns(params) {
      const data = unwrap(
        await client.GET("/api/v1/flows/instances", {
          params: { query: params },
        }),
      );
      return data.map(adaptFlowRun);
    },

    async listFlowItems(params) {
      const data = unwrap(
        await client.GET("/api/v1/flows/items", {
          params: { query: params },
        }),
      );
      return data.map(adaptFlowItem);
    },

    async retryFlowItem(itemId) {
      const data = unwrap(
        await client.POST("/api/v1/flows/items/{item_id}/retry", {
          params: { path: { item_id: itemId } },
        }),
      );
      return adaptFlowRun(data);
    },

    async dismissFlowItem(itemId) {
      const data = unwrap(
        await client.POST("/api/v1/flows/items/{item_id}/dismiss", {
          params: { path: { item_id: itemId } },
        }),
      );
      return adaptFlowItem(data);
    },

    async resendUncertainItem(itemId) {
      const data = unwrap(
        await client.POST("/api/v1/flows/items/{item_id}/resend", {
          params: { path: { item_id: itemId } },
        }),
      );
      return adaptFlowItem(data);
    },

    async manualSend(input) {
      return unwrap(
        await client.POST("/api/v1/flows/items/manual-send", {
          body: {
            pusher_ids: input.pusher_ids,
            message_ids: input.message_ids ?? null,
            item_ids: input.item_ids ?? null,
          },
        }),
      );
    },

    // Messages
    async listMessages(params) {
      const data = unwrap(
        await client.GET("/api/v1/messages", {
          params: { query: params },
        }),
      );
      return data.map(adaptMessage);
    },

    async getMessage(messageId) {
      const data = unwrap(
        await client.GET("/api/v1/messages/{message_id}", {
          params: { path: { message_id: messageId } },
        }),
      );
      return adaptMessage(data);
    },

    // Files
    async listFiles(params) {
      return unwrap(
        await client.GET("/api/v1/files", {
          params: { query: params },
        }),
      );
    },

    async getFile(fileId) {
      return unwrap(
        await client.GET("/api/v1/files/{file_id}", {
          params: { path: { file_id: fileId } },
        }),
      );
    },

    // Alerts
    async listAlerts() {
      const data = unwrap(await client.GET("/api/v1/alerts"));
      return data.map(adaptAlert);
    },

    async retryAlertDelivery(alertId, deliveryId) {
      const data = unwrap(
        await client.POST(
          "/api/v1/alerts/{alert_id}/deliveries/{delivery_id}/retry",
          {
            params: {
              path: { alert_id: alertId, delivery_id: deliveryId },
            },
          },
        ),
      );
      return adaptAlert(data);
    },

    async listAlertRecipients() {
      return unwrap(await client.GET("/api/v1/alerts/recipients"));
    },

    async addAlertRecipient(instanceId) {
      return unwrap(
        await client.POST("/api/v1/alerts/recipients", {
          body: { instance_id: instanceId },
        }),
      );
    },

    async removeAlertRecipient(instanceId) {
      const res = await client.DELETE(
        "/api/v1/alerts/recipients/{instance_id}",
        {
          params: { path: { instance_id: instanceId } },
        },
      );
      if (!res.response.ok) handleError(res.response.status, res.error);
    },

    // System
    async getSystemSettings() {
      const data = unwrap(await client.GET("/api/v1/system/settings"));
      return adaptSystemSettings(data);
    },

    async saveSystemSettings(patch) {
      const data = unwrap(
        await client.PATCH("/api/v1/system/settings", {
          body: patch,
        }),
      );
      return adaptSystemSettings(data);
    },

    async pruneExecutions() {
      const data = unwrap(await client.POST("/api/v1/system/prune"));
      const count = (data as Record<string, unknown>)?.pruned_count;
      return { pruned_count: typeof count === "number" ? count : 0 };
    },
  };
}
