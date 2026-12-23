import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/i18n";
import * as clientModule from "@/api/client";
import { queryKeys } from "@/api/hooks";
import { OverviewPage } from "./OverviewPage";

describe("OverviewPage summary counts", () => {
  it("reads failed/uncertain/open-alert/deduped-delivery counts from /summary and fetches only 6 recent runs", async () => {
    const listFlowRuns = vi.fn().mockResolvedValue({ items: [], total: 120 });
    const listFlowItems = vi.fn();
    const listAlerts = vi.fn();
    const getSummary = vi.fn().mockResolvedValue({
      items_failed: 14,
      items_uncertain: 9,
      alerts_open: 7,
      alerts_open_critical: 2,
      alert_deliveries_failed: 3,
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([]),
      listInstances: vi.fn().mockResolvedValue([]),
      listFlows: vi.fn().mockResolvedValue([]),
      listCrons: vi.fn().mockResolvedValue([]),
      listFlowRuns,
      listFlowItems,
      listAlerts,
      getSummary,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <MemoryRouter>
            <OverviewPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    // 14 + 9 = 23 attention items
    expect(await screen.findByText("23")).toBeInTheDocument();
    expect(screen.getByText("9 不确定 · 14 失败")).toBeInTheDocument();
    // 7 open alerts, 3 deduplicated failed deliveries
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("3 条投递失败")).toBeInTheDocument();

    expect(listFlowRuns).toHaveBeenCalledWith({ limit: 6, offset: 0 });
    expect(listFlowItems).not.toHaveBeenCalled();
    expect(listAlerts).not.toHaveBeenCalled();
  });
});

function makeBaseMocks() {
  return {
    listPlugins: vi.fn().mockResolvedValue([
      {
        name: "pushikoo-getter-arkann",
        version: "1.0.0",
        protocol_version: "1.0.0",
        registered: true,
        needs_config_fix: false,
        config_errors: [],
        config_version: 1,
        migration_pending: false,
        host_protocol_version: "1.0.0",
        manifest_config_version: 1,
        role: "getter" as const,
        status: "online" as const,
        url: "http://arkann:8000",
        nonce: "n-1",
        has_ui: false,
        ui_url: null,
        default_timeout_seconds: 30,
        last_heartbeat_at: null,
        in_flight_calls: [],
        duplicate_instance: false,
        instance_count: 1,
        config_schema: null,
        instance_config_schema: null,
        registered_at: null,
      },
    ]),
    listInstances: vi.fn().mockResolvedValue([]),
    listFlows: vi.fn().mockResolvedValue([
      {
        id: "flow-1",
        name: "官号",
        nodes: [],
        image_mode: "degrade" as const,
        baseline_completed_getter_ids: [],
        created_at: "2026-12-22T00:00:00Z",
        updated_at: "2026-12-22T00:00:00Z",
      },
    ]),
    listCrons: vi.fn().mockResolvedValue([]),
    listFlowRuns: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    getSummary: vi.fn().mockResolvedValue({
      items_failed: 2,
      items_uncertain: 1,
      alerts_open: 4,
      alerts_open_critical: 1,
      alert_deliveries_failed: 1,
    }),
  };
}

function renderOverview(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter>
          <OverviewPage />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("OverviewPage partial query failures", () => {
  it("shows 加载失败 for summary cards without 0 while keeping plugins and flows normal, and retries only failed queries", async () => {
    const user = userEvent.setup();
    const mocks = makeBaseMocks();
    mocks.getSummary
      .mockRejectedValueOnce(new Error("summary boom"))
      .mockResolvedValueOnce({
        items_failed: 5,
        items_uncertain: 3,
        alerts_open: 6,
        alerts_open_critical: 2,
        alert_deliveries_failed: 1,
      });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue(
      mocks as unknown as clientModule.PushikooApiClient,
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderOverview(qc);

    // Top retry banner + 2 failed KPI cards (attention items & open alerts)
    expect(await screen.findByText("部分数据加载失败")).toBeInTheDocument();
    expect(screen.getAllByText("加载失败")).toHaveLength(2);
    // Healthy cards still render
    expect(screen.getByText("全部在线")).toBeInTheDocument();
    expect(screen.getByText("1 个插件全部在线")).toBeInTheDocument();
    expect(screen.getByText("0 个定时任务启用中")).toBeInTheDocument();

    const pluginCallsBefore = mocks.listPlugins.mock.calls.length;
    const flowCallsBefore = mocks.listFlows.mock.calls.length;
    const runCallsBefore = mocks.listFlowRuns.mock.calls.length;

    // Click Retry -> ONLY summary is refetched, cards recover
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("3 不确定 · 5 失败")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.queryByText("部分数据加载失败")).not.toBeInTheDocument();
    expect(mocks.getSummary).toHaveBeenCalledTimes(2);
    expect(mocks.listPlugins).toHaveBeenCalledTimes(pluginCallsBefore);
    expect(mocks.listFlows).toHaveBeenCalledTimes(flowCallsBefore);
    expect(mocks.listFlowRuns).toHaveBeenCalledTimes(runCallsBefore);
  });

  it("shows 加载失败 in plugin KPI card and plugin list (not empty state or 0) when plugins query fails", async () => {
    const mocks = makeBaseMocks();
    mocks.listPlugins.mockRejectedValue(new Error("plugins boom"));

    vi.spyOn(clientModule, "getApiClient").mockReturnValue(
      mocks as unknown as clientModule.PushikooApiClient,
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderOverview(qc);

    expect(await screen.findByText("部分数据加载失败")).toBeInTheDocument();
    // Both plugin KPI card and plugin health list show 加载失败
    expect(screen.getAllByText("加载失败")).toHaveLength(2);
    expect(screen.queryByText("全部在线")).not.toBeInTheDocument();
    expect(screen.queryByText("暂无插件")).not.toBeInTheDocument();
    // Summary cards remain healthy
    expect(screen.getByText("1 不确定 · 2 失败")).toBeInTheDocument();
  });

  it("shows single all-clear line when there are no pending attention items", async () => {
    const mocks = makeBaseMocks();
    mocks.getSummary.mockResolvedValue({
      items_failed: 0,
      items_uncertain: 0,
      alerts_open: 0,
      alerts_open_critical: 0,
      alert_deliveries_failed: 0,
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue(
      mocks as unknown as clientModule.PushikooApiClient,
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderOverview(qc);

    expect(await screen.findByText("一切正常")).toBeInTheDocument();
    expect(screen.getByText("1 个插件全部在线")).toBeInTheDocument();
  });

  it("keeps displaying stale data when a background refresh fails", async () => {
    const mocks = makeBaseMocks();
    vi.spyOn(clientModule, "getApiClient").mockReturnValue(
      mocks as unknown as clientModule.PushikooApiClient,
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderOverview(qc);

    expect(await screen.findByText("1 不确定 · 2 失败")).toBeInTheDocument();

    // Next refetch fails, cached data must remain visible AND top banner must explain stale state
    mocks.getSummary.mockRejectedValueOnce(new Error("transient outage"));
    await act(async () => {
      await qc.refetchQueries({ queryKey: queryKeys.summary });
    });

    expect(
      await screen.findByText(
        "标为「加载失败」的内容没有取到，其他内容可能不是最新的。",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("1 不确定 · 2 失败")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.queryByText("加载失败")).not.toBeInTheDocument();
  });

  it("keeps healthy cards, 加载失败 placeholders, and a disabled retry button while retrying a failed query", async () => {
    const user = userEvent.setup();
    const mocks = makeBaseMocks();
    let resolveRetry!: (val: {
      items_failed: number;
      items_uncertain: number;
      alerts_open: number;
      alerts_open_critical: number;
      alert_deliveries_failed: number;
    }) => void;
    const pendingRetry = new Promise<{
      items_failed: number;
      items_uncertain: number;
      alerts_open: number;
      alerts_open_critical: number;
      alert_deliveries_failed: number;
    }>((resolve) => {
      resolveRetry = resolve;
    });

    mocks.getSummary
      .mockRejectedValueOnce(new Error("summary boom"))
      .mockImplementationOnce(() => pendingRetry);

    vi.spyOn(clientModule, "getApiClient").mockReturnValue(
      mocks as unknown as clientModule.PushikooApiClient,
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderOverview(qc);

    expect(await screen.findByText("部分数据加载失败")).toBeInTheDocument();
    expect(screen.getAllByText("加载失败")).toHaveLength(2);

    // Click Retry while 2nd request stays pending
    await user.click(screen.getByRole("button", { name: "重试" }));

    // Healthy cards MUST NOT disappear into skeleton
    expect(screen.getByText("0 个定时任务启用中")).toBeInTheDocument();
    expect(screen.getByText("全部在线")).toBeInTheDocument();
    // Failed cards & top banner stay visible with Retry disabled
    expect(screen.getByText("部分数据加载失败")).toBeInTheDocument();
    expect(screen.getAllByText("加载失败")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "重试" })).toBeDisabled();

    // Once retry resolves, cards recover cleanly
    await act(async () => {
      resolveRetry({
        items_failed: 7,
        items_uncertain: 2,
        alerts_open: 5,
        alerts_open_critical: 1,
        alert_deliveries_failed: 0,
      });
      await pendingRetry;
    });

    expect(await screen.findByText("2 不确定 · 7 失败")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.queryByText("部分数据加载失败")).not.toBeInTheDocument();
  });
});
