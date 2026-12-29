import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import "@/i18n";
import type { Message, Page } from "@/api/types";
import * as clientModule from "@/api/client";
import { MessagesPage } from "./MessagesPage";

function makeMessages(count: number, prefix = "msg"): Message[] {
  return Array.from({ length: count }, (_, i) => {
    const ts = new Date(Date.now() - i * 60_000).toISOString();
    return {
      id: `${prefix}-${i + 1}`,
      getter_instance_id: "inst-1",
      getter_instance_label: "getter / 1",
      getter_plugin: "pushikoo-getter-arkann",
      source_id: `SRC-${i + 1}`,
      covers: [`SRC-${i + 1}`],
      title: `Message ${i + 1}`,
      body: `Body ${i + 1}`,
      author: { name: "Author", id: null },
      urls: [],
      details: [],
      extra: {},
      ts,
      created_at: ts,
    };
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-search">{loc.search}</div>;
}

function renderMessages(initialUrl = "/messages") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Toaster>
          <MemoryRouter initialEntries={[initialUrl]}>
            <MessagesPage />
            <LocationProbe />
          </MemoryRouter>
        </Toaster>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("MessagesPage pagination & cross-page selection", () => {
  it("passes limit/offset, keeps URL page on mount, clamps empty page, and resets page on search", async () => {
    const user = userEvent.setup();
    const allMsgs = makeMessages(55);
    const listMessages = vi.fn(
      async (params: {
        search?: string;
        limit: number;
        offset: number;
      }): Promise<Page<Message>> => {
        const filtered = params.search
          ? allMsgs.filter((m) =>
              (m.title ?? "").toLowerCase().includes(params.search!.toLowerCase()),
            )
          : allMsgs;
        return {
          items: filtered.slice(params.offset, params.offset + params.limit),
          total: filtered.length,
        };
      },
    );

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      listMessages,
    } as unknown as clientModule.PushikooApiClient);

    // Mount directly on page 2 with size 20 (URL preserved across refresh)
    renderMessages("/messages?page=2&size=20");

    expect(await screen.findByText("Message 21")).toBeInTheDocument();
    expect(listMessages).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20, offset: 20 }),
    );
    expect(screen.getByText("第 21–40 条，共 55 条")).toBeInTheDocument();

    // Changing search resets back to page 1 (after debounce)
    const searchInput = screen.getByPlaceholderText("搜索标题、作者或正文…");
    await user.type(searchInput, "Message 1");
    await waitFor(
      () => {
        expect(listMessages).toHaveBeenLastCalledWith(
          expect.objectContaining({ search: "Message 1", limit: 20, offset: 0 }),
        );
      },
      { timeout: 1500 },
    );
    expect(screen.getByTestId("location-search").textContent).not.toContain(
      "page=2",
    );
  });

  it("clamps empty out-of-range page back to the last valid page when total > 0", async () => {
    const allMsgs = makeMessages(25);
    const listMessages = vi.fn(
      async (params: { limit: number; offset: number }): Promise<Page<Message>> => ({
        items: allMsgs.slice(params.offset, params.offset + params.limit),
        total: allMsgs.length,
      }),
    );

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      listMessages,
    } as unknown as clientModule.PushikooApiClient);

    // Start at page 5 (empty) with size 20; valid last page is page 2
    renderMessages("/messages?page=5&size=20");

    expect(await screen.findByText("Message 21")).toBeInTheDocument();
    expect(screen.getByTestId("location-search").textContent).toContain("page=2");
  });

  it("keeps selection across pages, select-all affects current page only, and clears on search", async () => {
    const user = userEvent.setup();
    const allMsgs = makeMessages(45);
    const listMessages = vi.fn(
      async (params: {
        search?: string;
        limit: number;
        offset: number;
      }): Promise<Page<Message>> => {
        const filtered = params.search
          ? allMsgs.filter((m) =>
              (m.title ?? "").toLowerCase().includes(params.search!.toLowerCase()),
            )
          : allMsgs;
        return {
          items: filtered.slice(params.offset, params.offset + params.limit),
          total: filtered.length,
        };
      },
    );

    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      listMessages,
    } as unknown as clientModule.PushikooApiClient);

    renderMessages("/messages?size=20");

    expect(await screen.findByText("Message 1")).toBeInTheDocument();

    // Select all on page 1 -> 20 selected
    await user.click(screen.getByRole("checkbox", { name: "全选" }));
    expect(screen.getByRole("button", { name: /批量重发 \(20\)/ })).toBeInTheDocument();

    // Go to page 2 -> previous 20 selections remain, select-all checkbox is unchecked
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("Message 21")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /批量重发 \(20\)/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "全选" })).toHaveAttribute(
      "aria-checked",
      "false",
    );

    // Select all on page 2 -> total becomes 40 (20 + 20)
    await user.click(screen.getByRole("checkbox", { name: "全选" }));
    expect(screen.getByRole("button", { name: /批量重发 \(40\)/ })).toBeInTheDocument();

    // Unselect all on page 2 -> page 1's 20 remain selected!
    await user.click(screen.getByRole("checkbox", { name: "全选" }));
    expect(screen.getByRole("button", { name: /批量重发 \(20\)/ })).toBeInTheDocument();

    // Search clears all selections (after debounce)
    await user.type(screen.getByPlaceholderText("搜索标题、作者或正文…"), "Message 5");
    await waitFor(
      () => {
        expect(
          screen.queryByRole("button", { name: /批量重发/ }),
        ).not.toBeInTheDocument();
      },
      { timeout: 1500 },
    );
  });
});

describe("Message details", () => {
  it("renders hard breaks only, shows every field and previews images", async () => {
    const user = userEvent.setup();
    const [message] = makeMessages(1);
    Object.assign(message!, {
      body: "first\\\nsecond\nthird\n\n![cover](https://example.test/a.png)",
      details: ["Reposted"],
      urls: ["https://example.test/post"],
      covers: ["SRC-1", "SRC-0"],
      extra: { mood: "calm" },
    });
    vi.spyOn(clientModule, "getApiClient").mockReturnValue({
      listInstances: vi.fn().mockResolvedValue([]),
      listMessages: vi.fn().mockResolvedValue({ items: [message], total: 1 }),
    } as unknown as clientModule.PushikooApiClient);
    renderMessages();

    await user.click(await screen.findByText("Message 1"));
    const paragraph = await screen.findByText(/first/);
    expect(paragraph.querySelectorAll("br")).toHaveLength(1);
    expect(screen.getByText("Reposted")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "https://example.test/post" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "cover" }));
    expect(
      (await screen.findByText("在新标签页打开")).closest("a"),
    ).toHaveAttribute("href", "https://example.test/a.png");
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByText("在新标签页打开")).not.toBeInTheDocument(),
    );

    // Escape closes only the preview.
    await user.click(screen.getByRole("tab", { name: "全部字段" }));
    expect(await screen.findByText("SRC-1, SRC-0")).toBeInTheDocument();
    expect(screen.getByText(/"mood": "calm"/)).toBeInTheDocument();
    expect(screen.getByText("msg-1")).toBeInTheDocument();
  });
});
