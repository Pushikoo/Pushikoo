import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ThemeProvider } from "@/lib/theme";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageSkeleton } from "@/components/common/StateViews";
import { Spinner } from "@/components/ui/spinner";
import { AppLayout } from "@/components/layout/AppLayout";
import { queryKeys, useSessionQuery } from "@/api/hooks";
import { ApiError, setUnauthorizedHandler } from "@/api/errors";
import { loginPath } from "@/lib/loginRedirect";

const LoginPage = lazy(() =>
  import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const OverviewPage = lazy(() =>
  import("@/pages/OverviewPage").then((m) => ({ default: m.OverviewPage })),
);
const PluginsPage = lazy(() =>
  import("@/pages/PluginsPage").then((m) => ({ default: m.PluginsPage })),
);
const InstancesPage = lazy(() =>
  import("@/pages/InstancesPage").then((m) => ({ default: m.InstancesPage })),
);
const FlowsPage = lazy(() =>
  import("@/pages/FlowsPage").then((m) => ({ default: m.FlowsPage })),
);
const CronsPage = lazy(() =>
  import("@/pages/CronsPage").then((m) => ({ default: m.CronsPage })),
);
const ExecutionsPage = lazy(() =>
  import("@/pages/ExecutionsPage").then((m) => ({ default: m.ExecutionsPage })),
);
const MessagesPage = lazy(() =>
  import("@/pages/MessagesPage").then((m) => ({ default: m.MessagesPage })),
);
const AlertsPage = lazy(() =>
  import("@/pages/AlertsPage").then((m) => ({ default: m.AlertsPage })),
);
const FilesPage = lazy(() =>
  import("@/pages/FilesPage").then((m) => ({ default: m.FilesPage })),
);
const SystemPage = lazy(() =>
  import("@/pages/SystemPage").then((m) => ({ default: m.SystemPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (failureCount, error) => {
        if (error instanceof ApiError && [401, 403, 404, 501].includes(error.status)) {
          return false;
        }
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
    },
  },
});

function UnauthorizedRedirectBridge() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(queryKeys.session, null);
      navigate("/login", { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate, qc]);

  return null;
}

function AuthGuard({ children }: { children: React.ReactNode }) {
  const sessionQuery = useSessionQuery();
  const location = useLocation();
  if (sessionQuery.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <Spinner className="size-5 text-primary" />
      </div>
    );
  }
  if (!sessionQuery.data) {
    return <Navigate to={loginPath(location.pathname + location.search)} replace />;
  }
  return <>{children}</>;
}

export function App() {
  const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <Toaster>
            <BrowserRouter basename={basename}>
              <UnauthorizedRedirectBridge />
              <Suspense fallback={<PageSkeleton />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route
                    element={
                      <AuthGuard>
                        <AppLayout />
                      </AuthGuard>
                    }
                  >
                    <Route index element={<OverviewPage />} />
                    <Route path="plugins" element={<PluginsPage />} />
                    <Route path="instances" element={<InstancesPage />} />
                    <Route path="flows" element={<FlowsPage />} />
                    <Route path="crons" element={<CronsPage />} />
                    <Route path="executions" element={<ExecutionsPage />} />
                    <Route path="messages" element={<MessagesPage />} />
                    <Route path="alerts" element={<AlertsPage />} />
                    <Route path="files" element={<FilesPage />} />
                    <Route path="system" element={<SystemPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                </Routes>
              </Suspense>
            </BrowserRouter>
          </Toaster>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
