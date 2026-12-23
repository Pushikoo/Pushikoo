import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import type { PluginInfo, PluginInstance, SecretAwareConfig } from "@/api/types";
import { queryKeys } from "@/api/hooks";
import * as clientModule from "@/api/client";
import { InstancesPage } from "./InstancesPage";

const mockPlugin: PluginInfo = {
  name: "pushikoo-custom-dict",
  registered: true,
  version: "1.0.0",
  protocol_version: "1.0.0",
  host_protocol_version: "1.0.0",
  manifest_config_version: 1,
  role: "pusher",
  status: "online",
  url: "http://custom:8000",
  nonce: "n-1",
  has_ui: false,
  ui_url: null,
  default_timeout_seconds: 30,
  last_heartbeat_at: null,
  in_flight_calls: [],
  duplicate_instance: false,
  instance_count: 1,
  config_schema: { type: "object", properties: {} },
  instance_config_schema: {
    type: "object",
    properties: {
      targets: {
        type: "object",
        title: "Targets",
        additionalProperties: {
          type: "object",
          required: ["endpoint"],
          properties: {
            endpoint: { type: "string", title: "Endpoint" },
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
  registered_at: null,
  needs_config_fix: false,
  config_errors: [],
  config_version: 1,
  migration_pending: false,
};

const mockInstance: PluginInstance = {
  id: "inst-dict-1",
  plugin_name: "pushikoo-custom-dict",
  identifier: "main",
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

describe("InstancesPage config dialog draft lifecycle", () => {
  it("loads dict entries on open and keeps edited draft + pasted secret mounted across refetches", async () => {
    const user = userEvent.setup();
    let serverConfig: SecretAwareConfig = {
      config_version: 1,
      migration_pending: false,
      data: { targets: { primary: { endpoint: "http://old:8000" } } },
      set_secret_paths: ["targets.primary.token"],
      schema_errors: [],
    };
    const getInstanceConfig = vi.fn(async () => structuredClone(serverConfig));
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([mockPlugin]),
      listInstances: vi.fn().mockResolvedValue([mockInstance]),
      getInstanceConfig,
      saveInstanceConfig: vi.fn(),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter>
              <InstancesPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("main");
    await user.click(screen.getByRole("button", { name: "编辑配置" }));

    // 1. Existing dictionary entry renders after load
    const endpointInput = await screen.findByDisplayValue("http://old:8000");
    expect(screen.getByText("已设置")).toBeInTheDocument();

    // Edit endpoint and paste a new secret
    await user.clear(endpointInput);
    await user.type(endpointInput, "http://edited:8000");
    await user.click(screen.getByRole("button", { name: "覆盖" }));
    const pwdInput = screen.getByPlaceholderText("输入新的密钥值以覆盖…");
    await user.type(pwdInput, "inst-secret-1");

    // 2a. Background refetch returning identical content must NOT remount or reset draft
    const callsBefore = getInstanceConfig.mock.calls.length;
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.instanceConfig(mockInstance.id),
      });
    });
    expect(getInstanceConfig.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(screen.getByDisplayValue("http://edited:8000")).toBe(endpointInput);
    expect(screen.getByDisplayValue("inst-secret-1")).toBe(pwdInput);

    // 2b. Background refetch returning different content must still keep user's edited draft
    serverConfig = {
      ...serverConfig,
      data: { targets: { primary: { endpoint: "http://server-v2:8000" } } },
    };
    const callsBeforeV2 = getInstanceConfig.mock.calls.length;
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.instanceConfig(mockInstance.id),
      });
    });
    expect(getInstanceConfig.mock.calls.length).toBeGreaterThan(callsBeforeV2);
    expect(screen.getByDisplayValue("http://edited:8000")).toBe(endpointInput);
    expect(screen.getByDisplayValue("inst-secret-1")).toBe(pwdInput);
  });

  it("updates unedited draft and renders new dictionary entries when refetch returns changed data", async () => {
    const user = userEvent.setup();
    let serverConfig: SecretAwareConfig = {
      config_version: 1,
      migration_pending: false,
      data: { targets: { primary: { endpoint: "http://old:8000" } } },
      set_secret_paths: [],
      schema_errors: [],
    };
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([mockPlugin]),
      listInstances: vi.fn().mockResolvedValue([mockInstance]),
      getInstanceConfig: vi.fn(async () => structuredClone(serverConfig)),
      saveInstanceConfig: vi.fn(),
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter>
              <InstancesPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("main");
    await user.click(screen.getByRole("button", { name: "编辑配置" }));
    await screen.findByDisplayValue("http://old:8000");

    serverConfig = {
      ...serverConfig,
      data: {
        targets: {
          primary: { endpoint: "http://updated:8000" },
          secondary: { endpoint: "http://secondary:8000" },
        },
      },
    };
    await act(async () => {
      await qc.refetchQueries({
        queryKey: queryKeys.instanceConfig(mockInstance.id),
      });
    });

    expect(await screen.findByDisplayValue("http://updated:8000")).toBeInTheDocument();
    expect(screen.getByDisplayValue("http://secondary:8000")).toBeInTheDocument();
  });

  it("blocks saving when schema validation fails and shows error summary", async () => {
    const user = userEvent.setup();
    const saveInstanceConfig = vi.fn();
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listPlugins: vi.fn().mockResolvedValue([mockPlugin]),
      listInstances: vi.fn().mockResolvedValue([mockInstance]),
      getInstanceConfig: vi.fn(async (): Promise<SecretAwareConfig> => ({
        config_version: 1,
        migration_pending: false,
        data: { targets: { primary: { endpoint: "http://old:8000" } } },
        set_secret_paths: [],
        schema_errors: [],
      })),
      saveInstanceConfig,
    } as unknown as clientModule.PushikooApiClient);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toaster>
            <MemoryRouter>
              <InstancesPage />
            </MemoryRouter>
          </Toaster>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("main");
    await user.click(screen.getByRole("button", { name: "编辑配置" }));
    const endpointInput = await screen.findByDisplayValue("http://old:8000");
    await user.clear(endpointInput);
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect(saveInstanceConfig).not.toHaveBeenCalled();
    expect(await screen.findByText("此项为必填")).toBeInTheDocument();
    expect(
      screen.getAllByText(/请修正后再保存/).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
