import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import * as clientModule from "@/api/client";
import type { Flow, PluginInstance } from "@/api/types";
import { ExecuteFlowDialog, FlowsPage } from "./FlowsPage";

const now = "2026-12-21T00:00:00Z";

const instanceMap: Record<string, PluginInstance> = {
  "g-1": {
    id: "g-1",
    plugin_name: "pushikoo-getter-arkann",
    plugin_role: "getter",
    identifier: "arkann-1",
    registered: true,
    needs_config_fix: false,
    config_errors: [],
    config_version: 1,
    migration_pending: false,
    has_ui: false,
    ui_url: null,
    created_at: now,
    updated_at: now,
  },
  "p-1": {
    id: "p-1",
    plugin_name: "pushikoo-processer-re",
    plugin_role: "processer",
    identifier: "re-common",
    registered: true,
    needs_config_fix: false,
    config_errors: [],
    config_version: 1,
    migration_pending: false,
    has_ui: false,
    ui_url: null,
    created_at: now,
    updated_at: now,
  },
  "s-1": {
    id: "s-1",
    plugin_name: "pushikoo-pusher-onebot",
    plugin_role: "pusher",
    identifier: "onebot-1",
    registered: true,
    needs_config_fix: false,
    config_errors: [],
    config_version: 1,
    migration_pending: false,
    has_ui: false,
    ui_url: null,
    created_at: now,
    updated_at: now,
  },
};

const flow: Flow = {
  id: "flow-test",
  name: "测试流程",
  nodes: ["g-1", "p-1", "s-1"],
  image_mode: "degrade",
  baseline_completed_getter_ids: ["g-1"],
  created_at: now,
  updated_at: now,
};

function renderDialog() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ExecuteFlowDialog flow={flow} instanceMap={instanceMap} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

describe("ExecuteFlowDialog subset validation", () => {
  it("requires at least 1 getter and 1 pusher while keeping processer optional", async () => {
    const user = userEvent.setup();
    renderDialog();

    const runButton = screen.getByRole("button", { name: "开始运行" });
    expect(runButton).toBeEnabled();

    // Unchecking processer keeps the subset valid
    await user.click(screen.getByText("re · re-common"));
    expect(runButton).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "已选 1 Getter · 0 Processer · 1 Pusher",
    );

    // Unchecking the only getter disables run and points users to Resend
    await user.click(screen.getByText("arkann · arkann-1"));
    expect(runButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("至少需要勾选 1 个 Getter 实例");
    expect(screen.getByRole("status")).toHaveTextContent("重发");

    // Re-check getter, uncheck pusher -> disabled with missing pusher message
    await user.click(screen.getByText("arkann · arkann-1"));
    await user.click(screen.getByText("onebot · onebot-1"));
    expect(runButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("至少需要勾选 1 个 Pusher 实例");

    // Clear all -> disabled with empty message
    await user.click(screen.getByRole("button", { name: "全不选" }));
    expect(runButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("请至少勾选 1 个 Getter 和 1 个 Pusher 实例");

    // Select all -> enabled again
    await user.click(screen.getByRole("button", { name: "全选" }));
    expect(runButton).toBeEnabled();
  });

  it("rejects subset whose first node is not a getter and warns on trailing nodes after last pusher", async () => {
    const user = userEvent.setup();
    const freeFlow: Flow = {
      ...flow,
      nodes: ["g-1", "s-1", "p-1"],
    };
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <ExecuteFlowDialog flow={freeFlow} instanceMap={instanceMap} onClose={() => {}} />
      </QueryClientProvider>,
    );

    const runButton = screen.getByRole("button", { name: "开始运行" });
    // Trailing processer after pusher stays valid with a warning
    expect(runButton).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("不会产生效果");

    // Unchecking the first node (getter) disables run because first node is now a pusher
    await user.click(screen.getByText("arkann · arkann-1"));
    expect(runButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("至少需要勾选 1 个 Getter 实例");
  });
});

describe("FlowEditorDialog validation", () => {
  it("keeps Save clickable when name is empty and shows inline required error on click", async () => {
    const user = userEvent.setup();
    const createFlow = vi.fn();
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listFlows: vi.fn().mockResolvedValue([]),
      listInstances: vi.fn().mockResolvedValue(Object.values(instanceMap)),
      listCrons: vi.fn().mockResolvedValue([]),
      listFlowRuns: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      createFlow,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter>
              <FlowsPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const createButtons = await screen.findAllByRole("button", { name: "新建流程" });
    await user.click(createButtons[0]!);
    const saveButton = await screen.findByRole("button", { name: "保存" });
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);
    expect(await screen.findByText("请输入流程名称")).toBeInTheDocument();
    expect(createFlow).not.toHaveBeenCalled();
  });
});
