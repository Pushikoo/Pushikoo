import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import type { FlowItem, FlowRun } from "@/api/types";
import * as clientModule from "@/api/client";
import { ExecutionsPage, SnapshotDialog } from "./ExecutionsPage";

const now = "2026-12-22T00:00:00Z";

const sampleItem: FlowItem = {
  id: "item-1",
  run_id: "run-1",
  flow_id: "flow-1",
  message_id: "msg-1",
  preview_title: "空跑测试消息",
  preview_excerpt: "摘要内容",
  status: "done",
  current_node_id: "inst-p1",
  current_node_label: "pushikoo-pusher-onebot / demo",
  last_error: null,
  error_code: null,
  retryable: false,
  push_dry_run: true,
  retried_by_run_id: null,
  auto_retry_at: null,
  snapshots: [],
  deliveries: [
    {
      id: "del-sent",
      node_index: 2,
      instance_id: "inst-p1",
      instance_label: "pushikoo-pusher-onebot / group-a",
      status: "sent",
      payload: null,
      dry_run: false,
      call_id: "call-1001",
      attempts: 1,
      retryable: false,
      last_error: null,
      started_at: now,
      finished_at: now,
    },
    {
      id: "del-dry",
      node_index: 3,
      instance_id: "inst-p2",
      instance_label: "pushikoo-pusher-email / ops",
      status: "dry_run",
      payload: {
        source_id: "simulated-42",
        title: "Simulated Alert",
      },
      dry_run: true,
      call_id: "call-1002",
      attempts: 0,
      retryable: false,
      last_error: null,
      started_at: now,
      finished_at: now,
    },
  ],
  created_at: now,
  updated_at: now,
};

describe("SnapshotDialog deliveries", () => {
  it("renders per-pusher outcomes including dry_run payload", () => {
    render(
      <TooltipProvider>
        <SnapshotDialog item={sampleItem} onClose={() => {}} />
      </TooltipProvider>,
    );

    expect(screen.getByText("逐 Pusher 投递结果")).toBeInTheDocument();
    expect(screen.getByText("onebot · group-a")).toBeInTheDocument();
    expect(screen.getByText("已送达")).toBeInTheDocument();
    expect(screen.getByText(/call-1001/)).toBeInTheDocument();

    expect(screen.getByText("email · ops")).toBeInTheDocument();
    expect(screen.getByText("Dry Run")).toBeInTheDocument();
    expect(screen.getByText("Dry Run 模拟将发出的内容与目标（payload）")).toBeInTheDocument();
    expect(screen.getByText(/simulated-42/)).toBeInTheDocument();
  });
});

function makeItem(overrides: Partial<FlowItem>): FlowItem {
  return {
    ...sampleItem,
    deliveries: [],
    snapshots: [],
    ...overrides,
  };
}

const sampleRun: FlowRun = {
  id: "run-1",
  flow_id: "flow-1",
  flow_name: "官号",
  kind: "scheduled",
  status: "failed",
  parent_run_id: null,
  is_baseline: false,
  push_dry_run: false,
  node_executions: [],
  item_counts: { failed: 3, done: 1 },
  started_at: "2026-12-22T00:00:00Z",
  finished_at: "2026-12-22T00:01:00Z",
  duration_ms: 60_000,
  created_at: "2026-12-22T00:00:00Z",
};

describe("ExecutionsPage auto-retry hints", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-22T05:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows future scheduled, waiting (overdue), none (null), and hides on non-failed items in list, run detail, and snapshot dialog", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const items: FlowItem[] = [
      makeItem({
        id: "item-future",
        preview_title: "未来自动重试条目",
        status: "failed",
        auto_retry_at: "2026-12-22T05:30:00Z",
      }),
      makeItem({
        id: "item-overdue",
        preview_title: "逾期等待重试条目",
        status: "failed",
        auto_retry_at: "2026-12-22T04:45:00Z",
      }),
      makeItem({
        id: "item-no-retry",
        preview_title: "不自动重试条目",
        status: "failed",
        auto_retry_at: null,
      }),
      makeItem({
        id: "item-done-with-ts",
        preview_title: "非失败带时间条目",
        status: "done",
        auto_retry_at: "2026-12-22T05:30:00Z",
      }),
    ];

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listFlows: vi.fn().mockResolvedValue([]),
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 3,
        items_uncertain: 0,
        alerts_open: 0,
        alerts_open_critical: 0,
        alert_deliveries_failed: 0,
      }),
      listFlowRuns: vi.fn().mockResolvedValue({ items: [sampleRun], total: 1 }),
      listFlowItems: vi.fn().mockResolvedValue({ items, total: items.length }),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter initialEntries={["/executions?tab=items"]}>
              <ExecutionsPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    // 1. Items list assertions
    const futureRow = (await screen.findByText("未来自动重试条目")).closest("tr")!;
    expect(within(futureRow).getByText(/将于 .* 自动重试/)).toBeInTheDocument();

    const overdueRow = screen.getByText("逾期等待重试条目").closest("tr")!;
    const waitingEl = within(overdueRow).getByText("等待自动重试");
    expect(waitingEl).toBeInTheDocument();
    await user.hover(waitingEl);
    expect(
      await screen.findByText("插件恢复在线且 Dry Run 关闭后会自动重试"),
    ).toBeInTheDocument();

    const noRetryRow = screen.getByText("不自动重试条目").closest("tr")!;
    expect(
      within(noRetryRow).queryByText(/将于 .* 自动重试|等待自动重试/),
    ).not.toBeInTheDocument();

    const doneRow = screen.getByText("非失败带时间条目").closest("tr")!;
    expect(
      within(doneRow).queryByText(/将于 .* 自动重试|等待自动重试/),
    ).not.toBeInTheDocument();

    // 2. Run detail dialog assertions
    await user.click(screen.getByRole("tab", { name: "流程运行" }));
    await user.click(await screen.findByText("官号"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/将于 .* 自动重试/)).toBeInTheDocument();
    expect(within(dialog).getByText("等待自动重试")).toBeInTheDocument();
    // Exactly 2 hints (only future & overdue failed items; not null or done)
    expect(
      within(dialog).getAllByText(/将于 .* 自动重试|等待自动重试/),
    ).toHaveLength(2);

    // 3. SnapshotDialog assertions
    const { unmount } = render(
      <TooltipProvider>
        <SnapshotDialog item={items[0]!} onClose={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getAllByText(/将于 .* 自动重试/).length).toBeGreaterThanOrEqual(2);
    unmount();
  });
});

describe("ExecutionsPage node timeline", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows messages skipped as too old only on the node that skipped them", async () => {
    const user = userEvent.setup();
    const node = {
      instance_label: "pushikoo-getter-arkann / 1",
      role: "getter" as const,
      status: "success" as const,
      started_at: now,
      finished_at: now,
      duration_ms: 1200,
      message: null,
      error_message: null,
      retryable: false,
    };
    const run: FlowRun = {
      ...sampleRun,
      status: "completed",
      item_counts: { done: 1 },
      node_executions: [
        {
          ...node,
          id: "ne-getter",
          node_index: 0,
          instance_id: "inst-g1",
          items_in: 3,
          items_out: 1,
          items_expired: 2,
          article_max_days: 180,
        },
        {
          ...node,
          id: "ne-pusher",
          node_index: 1,
          instance_id: "inst-p1",
          instance_label: "pushikoo-pusher-onebot / demo",
          role: "pusher",
          items_in: 1,
          items_out: 1,
          items_expired: 0,
          article_max_days: null,
        },
      ],
    };
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listFlows: vi.fn().mockResolvedValue([]),
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 0,
        items_uncertain: 0,
        alerts_open: 0,
        alerts_open_critical: 0,
        alert_deliveries_failed: 0,
      }),
      listFlowRuns: vi.fn().mockResolvedValue({ items: [run], total: 1 }),
      listFlowItems: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter initialEntries={["/executions?tab=runs"]}>
              <ExecutionsPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByText("官号"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("因超过 180 天跳过 2 条")).toBeInTheDocument();
    expect(within(dialog).getAllByText(/跳过 \d+ 条/)).toHaveLength(1);
  });
});

describe("ExecutionsPage preview & ignore confirm", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("omits leading dash in SnapshotDialog description when title is empty", () => {
    const noTitleItem = makeItem({ preview_title: "" });
    render(
      <TooltipProvider>
        <SnapshotDialog item={noTitleItem} onClose={() => {}} />
      </TooltipProvider>,
    );
    expect(
      screen.getByText("查看消息在每个节点处理后（已规范化为 pushikoo-md-1）的快照。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^\s*—/)).not.toBeInTheDocument();
  });

  it("cleans markdown excerpts and confirms before ignoring a failed item", async () => {
    const user = userEvent.setup();
    const dismissFlowItem = vi.fn().mockResolvedValue({
      ...sampleItem,
      status: "dismissed",
    });
    const failedItem = makeItem({
      id: "item-md-fail",
      status: "failed",
      preview_title: "",
      preview_excerpt: "\\# 公告&#32;详情&#10;![](pushikoo://files/abc)",
    });

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listFlows: vi.fn().mockResolvedValue([]),
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 1,
        items_uncertain: 0,
        alerts_open: 0,
        alerts_open_critical: 0,
        alert_deliveries_failed: 0,
      }),
      listFlowRuns: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listFlowItems: vi.fn().mockResolvedValue({ items: [failedItem], total: 1 }),
      dismissFlowItem,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter initialEntries={["/executions?tab=items"]}>
              <ExecutionsPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("# 公告 详情 [图片]")).toBeInTheDocument();
    expect(screen.queryByText(/pushikoo:\/\/files\/abc/)).not.toBeInTheDocument();

    const row = screen.getByText("# 公告 详情 [图片]").closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "操作" }));
    await user.click(await screen.findByRole("menuitem", { name: "忽略" }));

    expect(dismissFlowItem).not.toHaveBeenCalled();
    expect(await screen.findByText("忽略此条目？")).toBeInTheDocument();

    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "忽略" }));
    expect(dismissFlowItem).toHaveBeenCalledWith("item-md-fail");
  });
});
