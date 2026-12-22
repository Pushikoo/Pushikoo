import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/i18n";
import * as clientModule from "@/api/client";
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
