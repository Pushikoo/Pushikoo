import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import type { AlertRecipient, AlertRecord, PluginInstance } from "@/api/types";
import * as clientModule from "@/api/client";
import { AlertsPage } from "./AlertsPage";

function makeAlert(overrides: Partial<AlertRecord> = {}): AlertRecord {
  const now = new Date().toISOString();
  return {
    id: "alert-1",
    kind: "plugin_offline",
    title: "插件离线：demo",
    message: "连续 3 次心跳未响应。",
    plugin_name: "demo",
    instance_id: null,
    flow_id: null,
    action_url: null,
    severity: "normal",
    status: "open",
    merge_key: "plugin_offline:demo",
    occurrence_count: 1,
    created_at: now,
    last_occurred_at: now,
    resolved_at: null,
    last_notified_at: now,
    pending_stage: null,
    pending_since: null,
    delivery_count: 0,
    deliveries: [],
    ...overrides,
  };
}

function renderAlerts(initialUrl = "/alerts") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Toaster>
          <MemoryRouter initialEntries={[initialUrl]}>
            <AlertsPage />
          </MemoryRouter>
        </Toaster>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("AlertsPage event lifecycle", () => {
  it("defaults to status=open, shows open empty state, and switches to all", async () => {
    const user = userEvent.setup();
    const listAlerts = vi.fn(async (params: { status?: string }) => {
      if (params.status === "open") return { items: [], total: 0 };
      return {
        items: [makeAlert({ id: "a-res", status: "resolved", title: "历史已恢复" })],
        total: 1,
      };
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listAlerts,
      listAlertRecipients: vi.fn().mockResolvedValue([]),
      listInstances: vi.fn().mockResolvedValue([]),
    } as unknown as clientModule.PushikooApiClient);

    renderAlerts();

    expect(await screen.findByText("当前没有未恢复的告警")).toBeInTheDocument();
    expect(listAlerts).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", limit: 50, offset: 0 }),
    );

    await user.click(screen.getByRole("button", { name: "全部" }));
    expect(await screen.findByText("历史已恢复")).toBeInTheDocument();
    expect(listAlerts).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, limit: 50, offset: 0 }),
    );
  });

  it("uses backend severity instead of kind, shows occurrence count > 1, stages, and >20 delivery notice", async () => {
    const user = userEvent.setup();
    const twentyDeliveries = Array.from({ length: 20 }, (_, i) => ({
      id: `d-${i}`,
      notification_id: `n-${i}`,
      stage: (i === 0
        ? "opened"
        : i === 1
          ? "escalated"
          : i === 2
            ? "reminder"
            : "resolved") as "opened" | "escalated" | "reminder" | "resolved",
      recipient_instance_id: "r-1",
      recipient_label: "email / ops",
      status: "sent" as const,
      attempts: 1,
      next_retry_at: null,
      sent_at: new Date().toISOString(),
      last_error: null,
      dry_run: false,
    }));

    const listAlerts = vi.fn().mockResolvedValue({
      items: [
        // Deliberately pair offline kind with info severity and image_degraded with critical
        makeAlert({
          id: "a-info",
          kind: "plugin_offline",
          severity: "info",
          occurrence_count: 1,
          title: "离线但后端标为提示",
        }),
        makeAlert({
          id: "a-crit",
          kind: "image_degraded",
          severity: "critical",
          occurrence_count: 4,
          title: "降级但后端标为严重",
          delivery_count: 25,
          deliveries: twentyDeliveries,
        }),
      ],
      total: 2,
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listAlerts,
      listAlertRecipients: vi.fn().mockResolvedValue([]),
      listInstances: vi.fn().mockResolvedValue([]),
    } as unknown as clientModule.PushikooApiClient);

    renderAlerts();

    expect(await screen.findByText("离线但后端标为提示")).toBeInTheDocument();
    expect(screen.getByText("降级但后端标为严重")).toBeInTheDocument();
    expect(screen.getByLabelText("提示")).toBeInTheDocument();
    expect(screen.getByLabelText("严重")).toBeInTheDocument();
    expect(screen.getByText("累计 4 次")).toBeInTheDocument();
    expect(screen.queryByText("累计 1 次")).not.toBeInTheDocument();

    // Deliveries are collapsed by default; expand to inspect stages & truncation notice
    const toggle = screen.getByRole("button", { name: "已通知 25 人" });
    await user.click(toggle);

    // Notification stage labels
    expect(screen.getByText("首次")).toBeInTheDocument();
    expect(screen.getByText("升级")).toBeInTheDocument();
    expect(screen.getAllByText("提醒").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("恢复").length).toBeGreaterThanOrEqual(1);
    // Truncated delivery notice (> 20)
    expect(
      screen.getByText("仅显示最近 20 条，共 25 条，还有 5 条更早的投递记录。"),
    ).toBeInTheDocument();
  });

  it("confirms manual close with re-alert notice and calls resolveAlert", async () => {
    const user = userEvent.setup();
    const resolveAlert = vi.fn().mockResolvedValue(
      makeAlert({ status: "resolved", resolved_at: new Date().toISOString() }),
    );
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listAlerts: vi.fn().mockResolvedValue({
        items: [makeAlert({ id: "alert-open-1", title: "待关闭告警" })],
        total: 1,
      }),
      resolveAlert,
      listAlertRecipients: vi.fn().mockResolvedValue([]),
      listInstances: vi.fn().mockResolvedValue([]),
    } as unknown as clientModule.PushikooApiClient);

    renderAlerts();

    await screen.findByText("待关闭告警");
    await user.click(screen.getByRole("button", { name: "标记恢复" }));
    expect(screen.getByText(/再次发生时会重新告警/)).toBeInTheDocument();

    // Confirm button inside dialog
    const confirmButtons = screen.getAllByRole("button", { name: "标记恢复" });
    await user.click(confirmButtons[confirmButtons.length - 1]!);

    await waitFor(() => {
      expect(resolveAlert).toHaveBeenCalledWith("alert-open-1");
    });
  });

  it("shows info-only notice and saves recipient min_severity & notify_resolved on add and edit", async () => {
    const user = userEvent.setup();
    const existing: AlertRecipient = {
      instance_id: "inst-dt",
      plugin_name: "pushikoo-pusher-dingtalk",
      identifier: "cloud",
      min_severity: "normal",
      notify_resolved: true,
      added_at: new Date().toISOString(),
    };
    const pusher: PluginInstance = {
      id: "inst-sms",
      plugin_name: "pushikoo-evative7cloud-aliyunsms-alert",
      identifier: "emergency",
      plugin_role: "pusher",
      has_ui: false,
      ui_url: null,
      registered: true,
      needs_config_fix: false,
      config_errors: [],
      config_version: 1,
      migration_pending: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const addAlertRecipient = vi.fn().mockResolvedValue({
      instance_id: pusher.id,
      plugin_name: pusher.plugin_name,
      identifier: pusher.identifier,
      min_severity: "critical",
      notify_resolved: false,
      added_at: new Date().toISOString(),
    });
    const updateAlertRecipient = vi.fn().mockResolvedValue({
      ...existing,
      notify_resolved: false,
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listAlerts: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listAlertRecipients: vi.fn().mockResolvedValue([existing]),
      listInstances: vi.fn().mockResolvedValue([pusher]),
      addAlertRecipient,
      updateAlertRecipient,
    } as unknown as clientModule.PushikooApiClient);

    renderAlerts("/alerts?tab=recipients");

    expect(
      await screen.findByText(/「提示」级别只在界面显示，不发送通知。/),
    ).toBeInTheDocument();
    expect(await screen.findByText("cloud")).toBeInTheDocument();

    // Edit existing recipient notify_resolved switch (index 0 is the add form switch)
    const switches = screen.getAllByRole("switch");
    await user.click(switches[1]!);
    await waitFor(() => {
      expect(updateAlertRecipient).toHaveBeenCalledWith("inst-dt", {
        notify_resolved: false,
      });
    });

    // Edit existing recipient min_severity select
    await user.click(
      screen.getByRole("combobox", { name: "cloud 最低级别" }),
    );
    await user.click(await screen.findByText("仅严重"));
    await waitFor(() => {
      expect(updateAlertRecipient).toHaveBeenCalledWith("inst-dt", {
        min_severity: "critical",
      });
    });

    // Add new recipient with critical only & notify_resolved=false
    await user.click(screen.getByRole("combobox", { name: "Pusher 实例" }));
    await user.click(
      await screen.findByText(
        "evative7cloud-aliyunsms-alert · emergency",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "最低级别" }));
    await user.click(await screen.findByRole("option", { name: "仅严重" }));
    await user.click(switches[0]!);
    await user.click(screen.getByRole("button", { name: "添加接收实例" }));

    await waitFor(() => {
      expect(addAlertRecipient).toHaveBeenCalledWith({
        instance_id: "inst-sms",
        min_severity: "critical",
        notify_resolved: false,
      });
    });
  });
});
