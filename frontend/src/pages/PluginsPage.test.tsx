import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/i18n";
import type { PluginInfo } from "@/api/types";
import * as clientModule from "@/api/client";
import { PluginsPage } from "./PluginsPage";

const unregisteredPlugin: PluginInfo = {
  name: "pushikoo-legacy-getter",
  registered: false,
  version: null,
  protocol_version: null,
  host_protocol_version: "1.0.0",
  manifest_config_version: 1,
  role: "getter",
  status: "unknown",
  url: null,
  nonce: null,
  has_ui: false,
  ui_url: null,
  default_timeout_seconds: null,
  last_heartbeat_at: null,
  in_flight_calls: [],
  duplicate_instance: false,
  instance_count: 1,
  config_schema: null,
  instance_config_schema: null,
  registered_at: null,
  needs_config_fix: false,
  config_errors: [],
  config_version: 1,
  migration_pending: false,
};

describe("PluginsPage unregistered plugin", () => {
  it("shows waiting badge, disables config button, and never fetches config", async () => {
    const getPluginConfig = vi.fn();
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([unregisteredPlugin]),
      getPluginConfig,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <MemoryRouter>
            <PluginsPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("pushikoo-legacy-getter")).toBeInTheDocument();
    expect(screen.getAllByText("等待插件注册").length).toBeGreaterThanOrEqual(1);

    const configButton = screen.getByRole("button", { name: "插件级配置" });
    expect(configButton).toBeDisabled();
    expect(configButton).toHaveAttribute(
      "title",
      "插件尚未注册，暂时无法读取或修改配置",
    );
    expect(getPluginConfig).not.toHaveBeenCalled();
  });
});
