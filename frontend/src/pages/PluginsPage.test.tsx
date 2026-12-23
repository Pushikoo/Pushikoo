import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import type { PluginInfo, SecretAwareConfig } from "@/api/types";
import { queryKeys } from "@/api/hooks";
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

    expect(await screen.findByText("legacy")).toBeInTheDocument();
    expect(screen.getAllByText("等待插件注册").length).toBeGreaterThanOrEqual(1);

    const configButton = screen.getByRole("button", { name: "插件级配置" });
    expect(configButton).toBeDisabled();
    expect(configButton).not.toHaveAttribute("title");
    expect(getPluginConfig).not.toHaveBeenCalled();
  });

  it("disables config button when registered plugin has no config schema fields", async () => {
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([
        {
          ...unregisteredPlugin,
          name: "pushikoo-getter-empty",
          registered: true,
          status: "online",
          config_schema: { type: "object", properties: {} },
        },
      ]),
      getPluginConfig: vi.fn(),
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

    expect(await screen.findByText("empty")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "插件级配置" })).toBeDisabled();
  });
});

const onebotPlugin: PluginInfo = {
  ...unregisteredPlugin,
  name: "pushikoo-pusher-onebot",
  registered: true,
  version: "1.0.0",
  protocol_version: "1.0.0",
  role: "pusher",
  status: "online",
  url: "http://onebot:8000",
  config_schema: {
    type: "object",
    properties: {
      bots: {
        type: "object",
        title: "Bots",
        additionalProperties: {
          type: "object",
          required: ["url"],
          properties: {
            url: { type: "string", title: "API URL" },
            token: {
              anyOf: [{ type: "string" }, { type: "null" }],
              title: "Token",
              writeOnly: true,
            },
          },
        },
      },
    },
  },
};

const emailPlugin: PluginInfo = {
  ...unregisteredPlugin,
  name: "pushikoo-pusher-email",
  registered: true,
  version: "1.0.0",
  protocol_version: "1.0.0",
  role: "pusher",
  status: "online",
  url: "http://email:8000",
  config_schema: {
    type: "object",
    properties: {
      accounts: {
        type: "object",
        title: "Accounts",
        additionalProperties: {
          type: "object",
          properties: {
            host: { type: "string", title: "SMTP Host" },
          },
        },
      },
    },
  },
};

function renderPluginsPage(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Toaster>
          <MemoryRouter>
            <PluginsPage />
          </MemoryRouter>
        </Toaster>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("PluginsPage config dialog draft lifecycle", () => {
  it("loads dict entries on open and keeps edited draft + pasted secret mounted across refetches", async () => {
    const user = userEvent.setup();
    let serverConfig: SecretAwareConfig = {
      config_version: 1,
      migration_pending: false,
      data: { bots: { amiya: { url: "http://napcat:3000" } } },
      set_secret_paths: ["bots.amiya.token"],
      schema_errors: [],
    };
    const getPluginConfig = vi.fn(async () => structuredClone(serverConfig));
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([onebotPlugin]),
      getPluginConfig,
      savePluginConfig: vi.fn(),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPluginsPage(qc);

    await screen.findByText("onebot");
    await user.click(screen.getByRole("button", { name: "插件级配置" }));

    // 1. Existing dictionary entry renders after load
    const urlInput = await screen.findByDisplayValue("http://napcat:3000");
    expect(screen.getByText("已设置")).toBeInTheDocument();

    // Edit URL and paste a new secret
    await user.clear(urlInput);
    await user.type(urlInput, "http://edited:3000");
    await user.click(screen.getByRole("button", { name: "覆盖" }));
    const pwdInput = screen.getByPlaceholderText("输入新的密钥值以覆盖…");
    await user.type(pwdInput, "pasted-secret-1");

    // 2a. Background refetch returning identical content must NOT remount or reset draft
    const callsBefore = getPluginConfig.mock.calls.length;
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.pluginConfig("pushikoo-pusher-onebot"),
      });
    });
    expect(getPluginConfig.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(screen.getByDisplayValue("http://edited:3000")).toBe(urlInput);
    expect(screen.getByDisplayValue("pasted-secret-1")).toBe(pwdInput);

    // 2b. Background refetch returning different content must still keep user's edited draft
    serverConfig = {
      ...serverConfig,
      data: { bots: { amiya: { url: "http://server-v2:3000" } } },
    };
    const callsBeforeV2 = getPluginConfig.mock.calls.length;
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.pluginConfig("pushikoo-pusher-onebot"),
      });
    });
    expect(getPluginConfig.mock.calls.length).toBeGreaterThan(callsBeforeV2);
    expect(screen.getByDisplayValue("http://edited:3000")).toBe(urlInput);
    expect(screen.getByDisplayValue("pasted-secret-1")).toBe(pwdInput);
  });

  it("updates unedited draft and renders new dictionary entries when refetch returns changed data", async () => {
    const user = userEvent.setup();
    let serverConfig: SecretAwareConfig = {
      config_version: 1,
      migration_pending: false,
      data: { bots: { amiya: { url: "http://napcat:3000" } } },
      set_secret_paths: [],
      schema_errors: [],
    };
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([onebotPlugin]),
      getPluginConfig: vi.fn(async () => structuredClone(serverConfig)),
      savePluginConfig: vi.fn(),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPluginsPage(qc);

    await screen.findByText("onebot");
    await user.click(screen.getByRole("button", { name: "插件级配置" }));
    await screen.findByDisplayValue("http://napcat:3000");

    // User has NOT edited; server adds a new dictionary entry
    serverConfig = {
      ...serverConfig,
      data: {
        bots: {
          amiya: { url: "http://updated:3000" },
          backup: { url: "http://backup:3000" },
        },
      },
    };
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.pluginConfig("pushikoo-pusher-onebot"),
      });
    });

    expect(await screen.findByDisplayValue("http://updated:3000")).toBeInTheDocument();
    expect(screen.getByDisplayValue("http://backup:3000")).toBeInTheDocument();
  });

  it("discards unsaved draft when reopening the same plugin or switching plugins", async () => {
    const user = userEvent.setup();
    const getPluginConfig = vi.fn(async (name: string): Promise<SecretAwareConfig> => ({
      config_version: 1,
      migration_pending: false,
      data:
        name === "pushikoo-pusher-onebot"
          ? { bots: { amiya: { url: "http://napcat:3000" } } }
          : { accounts: { default: { host: "smtp.example.com" } } },
      set_secret_paths: [],
      schema_errors: [],
    }));
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([onebotPlugin, emailPlugin]),
      getPluginConfig,
      savePluginConfig: vi.fn(),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPluginsPage(qc);

    await screen.findByText("onebot");
    const buttons = screen.getAllByRole("button", { name: "插件级配置" });

    // Edit onebot, then cancel
    await user.click(buttons[0]!);
    const urlInput = await screen.findByDisplayValue("http://napcat:3000");
    await user.clear(urlInput);
    await user.type(urlInput, "http://unsaved:3000");
    await user.click(screen.getByRole("button", { name: "取消" }));

    // Reopen same plugin -> must NOT carry over unsaved draft
    await user.click(buttons[0]!);
    expect(await screen.findByDisplayValue("http://napcat:3000")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("http://unsaved:3000")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));

    // Open a different plugin -> must show email's own config
    await user.click(buttons[1]!);
    expect(await screen.findByDisplayValue("smtp.example.com")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("http://unsaved:3000")).not.toBeInTheDocument();
  });

  it("shows latest server content when reopening after a successful save", async () => {
    const user = userEvent.setup();
    let storedUrl = "http://napcat:3000";
    const getPluginConfig = vi.fn(async (): Promise<SecretAwareConfig> => ({
      config_version: 1,
      migration_pending: false,
      data: { bots: { amiya: { url: storedUrl } } },
      set_secret_paths: [],
      schema_errors: [],
    }));
    const savePluginConfig = vi.fn(
      async (_name: string, payload: Record<string, unknown>): Promise<SecretAwareConfig> => {
        const bots = payload.bots as Record<string, { url: string }>;
        storedUrl = bots.amiya!.url;
        return {
          config_version: 1,
          migration_pending: false,
          data: { bots: { amiya: { url: storedUrl } } },
          set_secret_paths: [],
          schema_errors: [],
        };
      },
    );
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([onebotPlugin]),
      getPluginConfig,
      savePluginConfig,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPluginsPage(qc);

    await screen.findByText("onebot");
    await user.click(screen.getByRole("button", { name: "插件级配置" }));

    const urlInput = await screen.findByDisplayValue("http://napcat:3000");
    await user.clear(urlInput);
    await user.type(urlInput, "http://saved-v2:3000");
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(savePluginConfig).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="dialog-content"]'),
      ).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "插件级配置" }));
    expect(await screen.findByDisplayValue("http://saved-v2:3000")).toBeInTheDocument();
  });
});
