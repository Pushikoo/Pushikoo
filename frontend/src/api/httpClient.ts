import createClient from "openapi-fetch";
import type { components, paths } from "./generated/schema";
import type { PushikooApiClient } from "./client";
import { extractApiError, notifyUnauthorized } from "./errors";
import type {
  AuthSession,
  Flow,
  FlowItemStatus,
  FlowRun,
  JsonSchema,
  PluginInfo,
  SystemSettings,
} from "./types";

type Schemas = components["schemas"];

function normalizeBaseUrl(raw?: string): string {
  return (raw || "").replace(/\/$/, "");
}

function adaptPlugin(raw: Schemas["PluginInfo"]): PluginInfo {
  return {
    ...raw,
    config_schema: (raw.config_schema as JsonSchema | null) ?? null,
    instance_config_schema:
      (raw.instance_config_schema as JsonSchema | null) ?? null,
  };
}

function adaptFlow(raw: Schemas["FlowOut"]): Flow {
  return {
    ...raw,
    baseline_completed_getter_ids: raw.baseline_completed_getter_ids ?? [],
  };
}

function adaptFlowRun(raw: Schemas["FlowRunOut"]): FlowRun {
  return {
    ...raw,
    item_counts: (raw.item_counts ?? {}) as Partial<Record<FlowItemStatus, number>>,
  };
}

function adaptSystemSettings(raw: Schemas["SystemSettingsOut"]): SystemSettings {
  return {
    ...raw,
    proxy: {
      http_proxy: raw.proxy.http_proxy ?? "",
      https_proxy: raw.proxy.https_proxy ?? "",
      no_proxy: raw.proxy.no_proxy ?? "",
    },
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
      return unwrap(res, { skipAuthRedirect: true }) ?? null;
    },

    async loginWithToken(token) {
      const res = await client.POST("/api/v1/auth/token", {
        body: { token },
      });
      return unwrap(res, { skipAuthRedirect: true });
    },

    async loginWithOidc() {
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
      return unwrap(await client.GET("/api/v1/instances"));
    },

    async createInstance(input) {
      return unwrap(await client.POST("/api/v1/instances", { body: input }));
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
      return unwrap(
        await client.PUT("/api/v1/instances/{instance_id}/config", {
          params: { path: { instance_id: instanceId } },
          body: payload,
        }),
      );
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

    // Summary
    async getSummary() {
      return unwrap(await client.GET("/api/v1/summary"));
    },

    // Executions & FlowItems
    async listFlowRuns(params) {
      const data = unwrap(
        await client.GET("/api/v1/flows/instances", {
          params: { query: params },
        }),
      );
      return {
        items: data.items.map(adaptFlowRun),
        total: data.total,
      };
    },

    async listFlowItems(params) {
      return unwrap(
        await client.GET("/api/v1/flows/items", {
          params: { query: params },
        }),
      );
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
      return unwrap(
        await client.POST("/api/v1/flows/items/{item_id}/dismiss", {
          params: { path: { item_id: itemId } },
        }),
      );
    },

    async resendUncertainItem(itemId) {
      return unwrap(
        await client.POST("/api/v1/flows/items/{item_id}/resend", {
          params: { path: { item_id: itemId } },
        }),
      );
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
      return unwrap(
        await client.GET("/api/v1/messages", {
          params: { query: params },
        }),
      );
    },

    async getMessage(messageId) {
      return unwrap(
        await client.GET("/api/v1/messages/{message_id}", {
          params: { path: { message_id: messageId } },
        }),
      );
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
    async listAlerts(params) {
      return unwrap(
        await client.GET("/api/v1/alerts", {
          params: { query: params },
        }),
      );
    },

    async resolveAlert(alertId) {
      return unwrap(
        await client.POST("/api/v1/alerts/{alert_id}/resolve", {
          params: { path: { alert_id: alertId } },
        }),
      );
    },

    async retryAlertDelivery(alertId, deliveryId) {
      return unwrap(
        await client.POST(
          "/api/v1/alerts/{alert_id}/deliveries/{delivery_id}/retry",
          {
            params: {
              path: { alert_id: alertId, delivery_id: deliveryId },
            },
          },
        ),
      );
    },

    async listAlertRecipients() {
      return unwrap(await client.GET("/api/v1/alerts/recipients"));
    },

    async addAlertRecipient(input) {
      return unwrap(
        await client.POST("/api/v1/alerts/recipients", {
          body: input,
        }),
      );
    },

    async updateAlertRecipient(instanceId, patch) {
      return unwrap(
        await client.PATCH("/api/v1/alerts/recipients/{instance_id}", {
          params: { path: { instance_id: instanceId } },
          body: patch,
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
          body: {
            ...patch,
            proxy: {
              http_proxy: patch.proxy.http_proxy || null,
              https_proxy: patch.proxy.https_proxy || null,
              no_proxy: patch.proxy.no_proxy || null,
            },
          },
        }),
      );
      return adaptSystemSettings(data);
    },

    async pruneExecutions() {
      return unwrap(await client.POST("/api/v1/system/prune"));
    },
  };
}
