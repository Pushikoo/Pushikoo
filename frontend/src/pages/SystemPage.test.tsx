import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/i18n";
import * as clientModule from "@/api/client";
import { createMockApiClient } from "@/api/mock/mockClient";
import { SystemPage } from "./SystemPage";

function renderWithRouter() {
  vi.spyOn(clientModule, "getApiClient").mockReturnValue(createMockApiClient());
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <Link to="/alerts">go-alerts</Link>
            <Outlet />
          </>
        ),
        children: [
          { path: "/system", element: <SystemPage /> },
          { path: "/alerts", element: <div>alerts-page</div> },
        ],
      },
    ],
    { initialEntries: ["/system"] },
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

describe("SystemPage unsaved-changes guard", () => {
  it("navigates freely when nothing changed", async () => {
    const user = userEvent.setup();
    const router = renderWithRouter();
    await screen.findByLabelText("HTTP 代理");
    await user.click(screen.getByText("go-alerts"));
    expect(await screen.findByText("alerts-page")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/alerts");
  });

  it("asks with an in-app dialog before leaving with unsaved changes", async () => {
    const user = userEvent.setup();
    const router = renderWithRouter();
    const input = await screen.findByLabelText("HTTP 代理");
    await user.type(input, "http://proxy:7890");

    await user.click(screen.getByText("go-alerts"));
    expect(await screen.findByText("离开此页？")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/system");

    await user.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(router.state.location.pathname).toBe("/system");
    expect(screen.getByLabelText("HTTP 代理")).toHaveValue("http://proxy:7890");

    await user.click(screen.getByText("go-alerts"));
    await user.click(await screen.findByRole("button", { name: "离开" }));
    expect(await screen.findByText("alerts-page")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/alerts");
  });
});
