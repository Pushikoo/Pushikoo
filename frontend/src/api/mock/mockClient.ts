import type { PushikooApiClient } from "@/api/client";
import type {
  AlertRecord,
  AuthSession,
  FlowItem,
  FlowRun,
  Page,
  SecretAwareConfig,
} from "@/api/types";
import { deepClone } from "@/lib/utils";
import {
  mergeWriteOnlyFields,
  redactWriteOnlyFields,
  validateAgainstSchema,
} from "./secretUtils";
import { createInitialMockState, MOCK_FILE_PREVIEWS } from "./seed";

const AUTH_STORAGE_KEY = "pushikoo.mock.session";

function delay(ms = 120): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function resolveMockFileUrl(fileId: string): string | null {
  return MOCK_FILE_PREVIEWS[fileId] ?? null;
}

function paginate<T>(list: T[], limit = 50, offset = 0): Page<T> {
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const safeOffset = Math.max(0, offset);
  return {
    items: deepClone(list.slice(safeOffset, safeOffset + safeLimit)),
    total: list.length,
  };
}

function formatAlertOut(alert: AlertRecord): AlertRecord {
  const copy = deepClone(alert);
  const all = [...(copy.deliveries ?? [])];
  const totalCount = Math.max(copy.delivery_count ?? 0, all.length);
  const latest20 = all.slice(-20);
  return {
    ...copy,
    deliveries: latest20,
    delivery_count: totalCount,
  };
}

function compareDesc(a: string, b: string, idA: string, idB: string): number {
  const diff = b.localeCompare(a);
  if (diff !== 0) return diff;
  return idB.localeCompare(idA);
}

export function createMockApiClient(): PushikooApiClient {
  const state = createInitialMockState();

  function loadSession(): AuthSession | null {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as AuthSession;
    } catch {
      return null;
    }
  }

  function saveSession(session: AuthSession | null) {
    try {
      if (session) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }

  function refreshPluginCounts() {
    for (const plugin of state.plugins) {
      plugin.instance_count = state.instances.filter(
        (i) => i.plugin_name === plugin.name,
      ).length;
    }
  }

  function buildSecretConfig(
    raw: Record<string, unknown>,
    schema: Parameters<typeof redactWriteOnlyFields>[1],
  ): SecretAwareConfig {
    const redacted = redactWriteOnlyFields(raw, schema, schema);
    const errors = validateAgainstSchema(raw, schema, schema);
    return {
      config_version: 1,
      migration_pending: false,
      data: (redacted.data as Record<string, unknown>) ?? {},
      set_secret_paths: redacted.setSecretPaths,
      schema_errors: errors,
    };
  }

  return {
    // Auth
    async getSession() {
      await delay(40);
      return loadSession();
    },

    async loginWithToken(token: string) {
      await delay(200);
      const trimmed = token.trim();
      if (!trimmed) {
        throw new Error("Token is required");
      }
      const session: AuthSession = {
        token: trimmed,
        user: { id: "token-admin", name: "Admin (Token)", method: "token" },
      };
      saveSession(session);
      return session;
    },

    async loginWithOidc() {
      await delay(260);
      const session: AuthSession = {
        token: "mock-oidc-session",
        user: { id: "oidc-admin", name: "Admin (OIDC)", method: "oidc" },
      };
      saveSession(session);
      return session;
    },

    async logout() {
      await delay(60);
      saveSession(null);
    },

    // Plugins
    async listPlugins() {
      await delay(90);
      refreshPluginCounts();
      return deepClone(state.plugins);
    },

    async getPluginConfig(pluginName) {
      await delay(80);
      const plugin = state.plugins.find((p) => p.name === pluginName);
      if (!plugin) throw new Error(`Plugin not found: ${pluginName}`);
      if (!plugin.registered || !plugin.config_schema) {
        throw new Error(`Plugin not registered: ${pluginName}`);
      }
      const raw = state.pluginConfigs[pluginName] ?? {};
      return buildSecretConfig(raw, plugin.config_schema);
    },

    async savePluginConfig(pluginName, payload) {
      await delay(140);
      const plugin = state.plugins.find((p) => p.name === pluginName);
      if (!plugin) throw new Error(`Plugin not found: ${pluginName}`);
      if (!plugin.registered || !plugin.config_schema) {
        throw new Error(`Plugin not registered: ${pluginName}`);
      }
      const prev = state.pluginConfigs[pluginName] ?? {};
      const merged = mergeWriteOnlyFields(
        prev,
        payload,
        plugin.config_schema,
        plugin.config_schema,
      ) as Record<string, unknown>;
      state.pluginConfigs[pluginName] = merged;
      plugin.needs_config_fix = false;
      plugin.config_errors = [];
      return buildSecretConfig(merged, plugin.config_schema);
    },

    async deletePlugin(pluginName) {
      await delay(120);
      state.plugins = state.plugins.filter((p) => p.name !== pluginName);
      const removedIds = new Set(
        state.instances
          .filter((i) => i.plugin_name === pluginName)
          .map((i) => i.id),
      );
      state.instances = state.instances.filter(
        (i) => i.plugin_name !== pluginName,
      );
      for (const id of removedIds) {
        delete state.instanceConfigs[id];
      }
      state.alertRecipients = state.alertRecipients.filter(
        (r) => !removedIds.has(r.instance_id),
      );
      delete state.pluginConfigs[pluginName];
    },

    // Instances
    async listInstances() {
      await delay(90);
      return deepClone(state.instances);
    },

    async createInstance(input) {
      await delay(140);
      const plugin = state.plugins.find((p) => p.name === input.plugin_name);
      if (!plugin) throw new Error(`Plugin not found: ${input.plugin_name}`);
      const dup = state.instances.find(
        (i) =>
          i.plugin_name === input.plugin_name &&
          i.identifier === input.identifier,
      );
      if (dup) {
        throw new Error(`Instance already exists: ${input.identifier}`);
      }
      const id = makeId("inst");
      const nowIso = new Date().toISOString();
      const errors = plugin.instance_config_schema
        ? validateAgainstSchema(
            {},
            plugin.instance_config_schema,
            plugin.instance_config_schema,
          )
        : [];
      const instance = {
        id,
        plugin_name: plugin.name,
        plugin_role: plugin.role,
        identifier: input.identifier,
        registered: plugin.registered,
        needs_config_fix: errors.length > 0,
        config_errors: errors,
        config_version: plugin.manifest_config_version ?? 1,
        migration_pending: false,
        has_ui: plugin.has_ui,
        ui_url: plugin.has_ui ? `/plugins/${plugin.name}/ui/instances/${id}/` : null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      state.instances.unshift(instance);
      state.instanceConfigs[id] = {};
      refreshPluginCounts();
      return deepClone(instance);
    },

    async deleteInstance(instanceId) {
      await delay(120);
      state.instances = state.instances.filter((i) => i.id !== instanceId);
      delete state.instanceConfigs[instanceId];
      state.alertRecipients = state.alertRecipients.filter(
        (r) => r.instance_id !== instanceId,
      );
      refreshPluginCounts();
    },

    async getInstanceConfig(instanceId) {
      await delay(80);
      const inst = state.instances.find((i) => i.id === instanceId);
      if (!inst) throw new Error(`Instance not found: ${instanceId}`);
      const plugin = state.plugins.find((p) => p.name === inst.plugin_name);
      if (!plugin) throw new Error(`Plugin not found: ${inst.plugin_name}`);
      if (!plugin.registered || !plugin.instance_config_schema) {
        throw new Error(`Plugin not registered: ${inst.plugin_name}`);
      }
      const raw = state.instanceConfigs[instanceId] ?? {};
      return buildSecretConfig(raw, plugin.instance_config_schema);
    },

    async saveInstanceConfig(instanceId, payload) {
      await delay(150);
      const inst = state.instances.find((i) => i.id === instanceId);
      if (!inst) throw new Error(`Instance not found: ${instanceId}`);
      const plugin = state.plugins.find((p) => p.name === inst.plugin_name);
      if (!plugin) throw new Error(`Plugin not found: ${inst.plugin_name}`);
      if (!plugin.registered || !plugin.instance_config_schema) {
        throw new Error(`Plugin not registered: ${inst.plugin_name}`);
      }
      const prev = state.instanceConfigs[instanceId] ?? {};
      const merged = mergeWriteOnlyFields(
        prev,
        payload,
        plugin.instance_config_schema,
        plugin.instance_config_schema,
      ) as Record<string, unknown>;
      state.instanceConfigs[instanceId] = merged;
      const cfg = buildSecretConfig(merged, plugin.instance_config_schema);
      const errors = cfg.schema_errors ?? [];
      inst.needs_config_fix = errors.length > 0;
      inst.config_errors = errors;
      inst.updated_at = new Date().toISOString();
      return { instance: deepClone(inst), config: cfg };
    },

    // Flows
    async listFlows() {
      await delay(90);
      return deepClone(state.flows);
    },

    async createFlow(input) {
      await delay(150);
      const nowIso = new Date().toISOString();
      const flow = {
        id: makeId("flow"),
        name: input.name,
        nodes: [...input.nodes],
        image_mode: input.image_mode,
        baseline_completed_getter_ids: [],
        created_at: nowIso,
        updated_at: nowIso,
      };
      state.flows.unshift(flow);
      return deepClone(flow);
    },

    async updateFlow(flowId, input) {
      await delay(150);
      const flow = state.flows.find((f) => f.id === flowId);
      if (!flow) throw new Error(`Flow not found: ${flowId}`);
      flow.name = input.name;
      flow.nodes = [...input.nodes];
      flow.image_mode = input.image_mode;
      flow.updated_at = new Date().toISOString();
      return deepClone(flow);
    },

    async deleteFlow(flowId) {
      await delay(120);
      state.flows = state.flows.filter((f) => f.id !== flowId);
      state.crons = state.crons.filter((c) => c.flow_id !== flowId);
    },

    async executeFlow(flowId, includeNodes) {
      await delay(180);
      const flow = state.flows.find((f) => f.id === flowId);
      if (!flow) throw new Error(`Flow not found: ${flowId}`);
      const nodesToRun =
        includeNodes && includeNodes.length > 0 ? includeNodes : flow.nodes;
      const nowIso = new Date().toISOString();
      const run: FlowRun = {
        id: makeId("run"),
        flow_id: flow.id,
        flow_name: flow.name,
        kind: "manual",
        status: "completed",
        parent_run_id: null,
        is_baseline: false,
        push_dry_run: state.system.push_dry_run,
        node_executions: nodesToRun.map((nodeId, idx) => {
          const inst = state.instances.find((i) => i.id === nodeId);
          return {
            id: makeId("ne"),
            node_index: idx,
            instance_id: nodeId,
            instance_label: inst
              ? `${inst.plugin_name} / ${inst.identifier}`
              : nodeId,
            role: inst?.plugin_role ?? "getter",
            status: "success",
            started_at: nowIso,
            finished_at: nowIso,
            duration_ms: 180 + idx * 120,
            items_in: idx === 0 ? 0 : 1,
            items_out: 1,
            items_expired: 0,
            article_max_days: (inst?.plugin_role ?? "getter") === "getter" ? 180 : null,
            message: "mock manual run completed",
            error_message: null,
            retryable: false,
          };
        }),
        item_counts: { done: 1 },
        started_at: nowIso,
        finished_at: nowIso,
        duration_ms: 360 + nodesToRun.length * 120,
        created_at: nowIso,
      };
      state.flowRuns.unshift(run);
      return deepClone(run);
    },

    // Crons
    async listCrons() {
      await delay(80);
      return deepClone(state.crons);
    },

    async createCron(input) {
      await delay(140);
      const cron = {
        id: makeId("cron"),
        flow_id: input.flow_id,
        expression: input.expression,
        enabled: input.enabled,
        timezone: state.system.timezone,
        last_run_at: null,
        created_at: new Date().toISOString(),
      };
      state.crons.unshift(cron);
      return deepClone(cron);
    },

    async updateCron(cronId, patch) {
      await delay(120);
      const cron = state.crons.find((c) => c.id === cronId);
      if (!cron) throw new Error(`Cron not found: ${cronId}`);
      if (patch.flow_id !== undefined) cron.flow_id = patch.flow_id;
      if (patch.expression !== undefined) cron.expression = patch.expression;
      if (patch.enabled !== undefined) cron.enabled = patch.enabled;
      cron.timezone = state.system.timezone;
      return deepClone(cron);
    },

    async deleteCron(cronId) {
      await delay(100);
      state.crons = state.crons.filter((c) => c.id !== cronId);
    },

    // Summary
    async getSummary() {
      await delay(50);
      let items_failed = 0;
      let items_uncertain = 0;
      for (const item of state.flowItems) {
        if (item.status === "failed") items_failed += 1;
        else if (item.status === "uncertain") items_uncertain += 1;
      }
      let alerts_open = 0;
      let alerts_open_critical = 0;
      const failedDeliveryIds = new Set<string>();
      for (const alert of state.alerts) {
        if (alert.status === "open") {
          alerts_open += 1;
          if (alert.severity === "critical") alerts_open_critical += 1;
        }
        for (const del of alert.deliveries ?? []) {
          if (del.status === "failed") {
            failedDeliveryIds.add(del.id);
          }
        }
      }
      return {
        items_failed,
        items_uncertain,
        alerts_open,
        alerts_open_critical,
        alert_deliveries_failed: failedDeliveryIds.size,
      };
    },

    // Executions & FlowItems
    async listFlowRuns(params) {
      await delay(90);
      let items = [...state.flowRuns];
      if (params?.flow_id) {
        items = items.filter((r) => r.flow_id === params.flow_id);
      }
      if (params?.status) {
        items = items.filter((r) => r.status === params.status);
      }
      if (params?.kind) {
        items = items.filter((r) => r.kind === params.kind);
      }
      items.sort((a, b) => compareDesc(a.created_at, b.created_at, a.id, b.id));
      return paginate(items, params.limit, params.offset);
    },

    async listFlowItems(params) {
      await delay(90);
      let items = [...state.flowItems];
      if (params?.flow_id) {
        items = items.filter((i) => i.flow_id === params.flow_id);
      }
      if (params?.run_id) {
        items = items.filter((i) => i.run_id === params.run_id);
      }
      if (params?.status) {
        items = items.filter((i) => i.status === params.status);
      }
      items.sort((a, b) => compareDesc(a.created_at, b.created_at, a.id, b.id));
      return paginate(items, params.limit, params.offset);
    },

    async retryFlowItem(itemId) {
      await delay(160);
      const item = state.flowItems.find((i) => i.id === itemId);
      if (!item) throw new Error(`FlowItem not found: ${itemId}`);
      const nowIso = new Date().toISOString();
      const flow = state.flows.find((f) => f.id === item.flow_id);
      const run: FlowRun = {
        id: makeId("run"),
        flow_id: item.flow_id,
        flow_name: flow?.name ?? item.flow_id ?? "unknown",
        kind: "retry",
        status: "completed",
        parent_run_id: item.run_id,
        is_baseline: false,
        push_dry_run: state.system.push_dry_run,
        node_executions: [
          {
            id: makeId("ne"),
            node_index: 0,
            instance_id: item.current_node_id ?? "unknown",
            instance_label: item.current_node_label ?? "unknown",
            role: "pusher",
            status: "success",
            started_at: nowIso,
            finished_at: nowIso,
            duration_ms: 420,
            items_in: 1,
            items_out: 1,
            items_expired: 0,
            article_max_days: null,
            message: "retry succeeded",
            error_message: null,
            retryable: false,
          },
        ],
        item_counts: { done: 1 },
        started_at: nowIso,
        finished_at: nowIso,
        duration_ms: 420,
        created_at: nowIso,
      };
      item.status = "retried";
      item.retried_by_run_id = run.id;
      item.auto_retry_at = null;
      item.updated_at = nowIso;
      state.flowRuns.unshift(run);
      return deepClone(run);
    },

    async dismissFlowItem(itemId) {
      await delay(120);
      const item = state.flowItems.find((i) => i.id === itemId);
      if (!item) throw new Error(`FlowItem not found: ${itemId}`);
      item.status = "dismissed";
      item.auto_retry_at = null;
      item.updated_at = new Date().toISOString();
      return deepClone(item);
    },

    async resendUncertainItem(itemId) {
      await delay(180);
      const item = state.flowItems.find((i) => i.id === itemId);
      if (!item) throw new Error(`FlowItem not found: ${itemId}`);
      const nowIso = new Date().toISOString();
      item.status = "done";
      item.last_error = null;
      item.auto_retry_at = null;
      item.updated_at = nowIso;
      const snaps = item.snapshots ?? [];
      const lastSnap = snaps[snaps.length - 1];
      if (lastSnap) {
        lastSnap.status = "ok";
        lastSnap.error = null;
      }
      const parentRun = state.flowRuns.find((r) => r.id === item.run_id);
      if (parentRun && parentRun.status === "uncertain") {
        const stillUncertain = state.flowItems.some(
          (i) => i.run_id === parentRun.id && i.status === "uncertain",
        );
        if (!stillUncertain) {
          parentRun.status = "completed";
        }
      }
      return deepClone(item as FlowItem);
    },

    async manualSend(input) {
      await delay(180);
      const nowIso = new Date().toISOString();
      const count = input.message_ids?.length || input.item_ids?.length || 1;
      const run: FlowRun = {
        id: makeId("run"),
        flow_id: "manual",
        flow_name: "Manual Resend",
        kind: "manual",
        status: "completed",
        parent_run_id: null,
        is_baseline: false,
        push_dry_run: state.system.push_dry_run,
        node_executions: input.pusher_ids.map((pid, idx) => {
          const inst = state.instances.find((i) => i.id === pid);
          return {
            id: makeId("ne"),
            node_index: idx,
            instance_id: pid,
            instance_label: inst
              ? `${inst.plugin_name} / ${inst.identifier}`
              : pid,
            role: "pusher",
            status: "success",
            started_at: nowIso,
            finished_at: nowIso,
            duration_ms: 310,
            items_in: count,
            items_out: count,
            items_expired: 0,
            article_max_days: null,
            message: `sent ${count} item(s)`,
            error_message: null,
            retryable: false,
          };
        }),
        item_counts: { done: count },
        started_at: nowIso,
        finished_at: nowIso,
        duration_ms: 310 * input.pusher_ids.length,
        created_at: nowIso,
      };
      state.flowRuns.unshift(run);
      return { run_id: run.id };
    },

    // Messages
    async listMessages(params) {
      await delay(90);
      let list = [...state.messages];
      if (params?.getter_instance_id) {
        list = list.filter(
          (m) => m.getter_instance_id === params.getter_instance_id,
        );
      }
      if (params?.search) {
        const q = params.search.toLowerCase();
        list = list.filter(
          (m) =>
            (m.title ?? "").toLowerCase().includes(q) ||
            (m.author?.name ?? "").toLowerCase().includes(q) ||
            m.body.toLowerCase().includes(q) ||
            m.source_id.toLowerCase().includes(q),
        );
      }
      list.sort((a, b) => compareDesc(a.ts, b.ts, a.id, b.id));
      return paginate(list, params.limit, params.offset);
    },

    async getMessage(messageId) {
      await delay(70);
      const msg = state.messages.find((m) => m.id === messageId);
      if (!msg) throw new Error(`Message not found: ${messageId}`);
      return deepClone(msg);
    },

    // Files
    async listFiles(params) {
      await delay(80);
      let list = [...state.files];
      if (params?.status) {
        list = list.filter((f) => f.status === params.status);
      }
      if (params?.search) {
        const q = params.search.toLowerCase();
        list = list.filter(
          (f) =>
            f.filename.toLowerCase().includes(q) ||
            f.id.toLowerCase().includes(q) ||
            f.mime.toLowerCase().includes(q),
        );
      }
      list.sort((a, b) => compareDesc(a.created_at, b.created_at, a.id, b.id));
      return paginate(list, params.limit, params.offset);
    },

    async getFile(fileId) {
      await delay(60);
      const file = state.files.find((f) => f.id === fileId);
      if (!file) throw new Error(`File not found: ${fileId}`);
      return deepClone(file);
    },

    // Alerts
    async listAlerts(params) {
      await delay(90);
      let list = [...state.alerts];
      if (params?.status) {
        list = list.filter((a) => a.status === params.status);
      }
      if (params?.severity) {
        list = list.filter((a) => a.severity === params.severity);
      }
      list.sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === "open" ? -1 : 1;
        }
        return compareDesc(
          a.last_occurred_at,
          b.last_occurred_at,
          a.id,
          b.id,
        );
      });
      const page = paginate(list, params.limit, params.offset);
      return {
        items: page.items.map(formatAlertOut),
        total: page.total,
      };
    },

    async resolveAlert(alertId) {
      await delay(120);
      const alert = state.alerts.find((a) => a.id === alertId);
      if (!alert) throw new Error(`Alert not found: ${alertId}`);
      if (alert.status === "open") {
        alert.status = "resolved";
        alert.resolved_at = new Date().toISOString();
        alert.pending_stage = null;
        alert.pending_since = null;
      }
      return formatAlertOut(alert);
    },

    async retryAlertDelivery(alertId, deliveryId) {
      await delay(140);
      const alert = state.alerts.find((a) => a.id === alertId);
      if (!alert) throw new Error(`Alert not found: ${alertId}`);
      const delivery = (alert.deliveries ?? []).find((d) => d.id === deliveryId);
      if (!delivery) throw new Error(`Delivery not found: ${deliveryId}`);
      // Update any sibling events sharing this merged notification delivery
      for (const candidate of state.alerts) {
        for (const d of candidate.deliveries ?? []) {
          if (d.id === deliveryId) {
            d.status = "pending";
            d.next_retry_at = new Date(Date.now() + 30_000).toISOString();
            d.last_error = null;
          }
        }
      }
      return formatAlertOut(alert);
    },

    async listAlertRecipients() {
      await delay(70);
      return deepClone(state.alertRecipients);
    },

    async addAlertRecipient(input) {
      await delay(120);
      const inst = state.instances.find((i) => i.id === input.instance_id);
      if (!inst) throw new Error(`Instance not found: ${input.instance_id}`);
      if (inst.plugin_role !== "pusher") {
        throw new Error("Only pusher instances can receive alerts");
      }
      const existing = state.alertRecipients.find(
        (r) => r.instance_id === input.instance_id,
      );
      if (existing) return deepClone(existing);
      const recipient = {
        instance_id: inst.id,
        plugin_name: inst.plugin_name,
        identifier: inst.identifier,
        min_severity: input.min_severity ?? "normal",
        notify_resolved: input.notify_resolved ?? true,
        added_at: new Date().toISOString(),
      };
      state.alertRecipients.push(recipient);
      return deepClone(recipient);
    },

    async updateAlertRecipient(instanceId, patch) {
      await delay(100);
      const rec = state.alertRecipients.find(
        (r) => r.instance_id === instanceId,
      );
      if (!rec) throw new Error(`Recipient not found: ${instanceId}`);
      if (patch.min_severity !== undefined && patch.min_severity !== null) {
        rec.min_severity = patch.min_severity;
      }
      if (
        patch.notify_resolved !== undefined &&
        patch.notify_resolved !== null
      ) {
        rec.notify_resolved = patch.notify_resolved;
      }
      return deepClone(rec);
    },

    async removeAlertRecipient(instanceId) {
      await delay(100);
      state.alertRecipients = state.alertRecipients.filter(
        (r) => r.instance_id !== instanceId,
      );
    },

    // System
    async getSystemSettings() {
      await delay(80);
      return deepClone(state.system);
    },

    async saveSystemSettings(patch) {
      await delay(150);
      state.system = {
        ...state.system,
        proxy: deepClone(patch.proxy),
        policy: deepClone(patch.policy),
        timezone: patch.timezone,
        public_base_url: patch.public_base_url.trim(),
        push_dry_run: patch.push_dry_run,
        capabilities: {
          ...state.system.capabilities,
          public_url_enabled: Boolean(patch.public_base_url.trim()),
        },
      };
      for (const cron of state.crons) {
        cron.timezone = state.system.timezone;
      }
      return deepClone(state.system);
    },
  };
}
