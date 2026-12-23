import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/i18n";
import { ThemeProvider } from "@/lib/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as clientModule from "@/api/client";
import { AppLayout } from "./AppLayout";

describe("AppLayout dry-run banner", () => {
  it("shows global warning banner when push_dry_run is enabled", async () => {
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 0,
        items_uncertain: 0,
        alerts_open: 0,
        alerts_open_critical: 0,
        alert_deliveries_failed: 0,
      }),
      getSystemSettings: vi.fn().mockResolvedValue({
        proxy: { http_proxy: "", https_proxy: "", no_proxy: "" },
        policy: {
          article_max_days: 180,
          getter_fetch_retries: 3,
          run_on_startup: false,
          flow_timeout_seconds: 600,
          warning_retry_max_hours: 24,
        },
        timezone: "Asia/Shanghai",
        public_base_url: "",
        push_dry_run: true,
        capabilities: {
          host_version: "1.0.0",
          protocol_version: "1.0.0",
          host_boot_id: "b-1",
          markdown: "pushikoo-md-1",
          max_upload_bytes: 52_428_800,
          public_url_enabled: false,
          ui_proxy_enabled: true,
        },
      }),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter>
              <AppLayout />
            </MemoryRouter>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/Dry Run 已开启/),
    ).toBeInTheDocument();
  });

  it("renders five navigation groups and footer frontend/backend version", async () => {
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 0,
        items_uncertain: 0,
        alerts_open: 0,
        alerts_open_critical: 0,
        alert_deliveries_failed: 0,
      }),
      getSystemSettings: vi.fn().mockResolvedValue({
        proxy: { http_proxy: "", https_proxy: "", no_proxy: "" },
        policy: {
          article_max_days: 180,
          getter_fetch_retries: 3,
          run_on_startup: false,
          flow_timeout_seconds: 600,
          warning_retry_max_hours: 24,
        },
        timezone: "Asia/Shanghai",
        public_base_url: "",
        push_dry_run: false,
        capabilities: {
          host_version: "1.1.0",
          protocol_version: "1.0.0",
          host_boot_id: "b-1",
          markdown: "pushikoo-md-1",
          max_upload_bytes: 52_428_800,
          public_url_enabled: false,
          ui_proxy_enabled: true,
        },
      }),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter>
              <AppLayout />
            </MemoryRouter>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/后端 1\.1\.0/)).toBeInTheDocument();
    expect(screen.getAllByText("概览").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("同步")).toBeInTheDocument();
    expect(screen.getByText("数据")).toBeInTheDocument();
    expect(screen.getByText("运维")).toBeInTheDocument();
  });

  it("renders executions badge count from /summary without calling listFlowItems", async () => {
    const listFlowItems = vi.fn();
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      listFlowItems,
      getSummary: vi.fn().mockResolvedValue({
        items_failed: 12,
        items_uncertain: 7,
        alerts_open: 3,
        alerts_open_critical: 1,
        alert_deliveries_failed: 2,
      }),
      getSystemSettings: vi.fn().mockResolvedValue({
        proxy: { http_proxy: "", https_proxy: "", no_proxy: "" },
        policy: {
          article_max_days: 180,
          getter_fetch_retries: 3,
          run_on_startup: false,
          flow_timeout_seconds: 600,
          warning_retry_max_hours: 24,
        },
        timezone: "Asia/Shanghai",
        public_base_url: "",
        push_dry_run: false,
        capabilities: {
          host_version: "1.0.0",
          protocol_version: "1.0.0",
          host_boot_id: "b-1",
          markdown: "pushikoo-md-1",
          max_upload_bytes: 52_428_800,
          public_url_enabled: false,
          ui_proxy_enabled: true,
        },
      }),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter>
              <AppLayout />
            </MemoryRouter>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("19")).toBeInTheDocument();
    expect(listFlowItems).not.toHaveBeenCalled();
  });
});
