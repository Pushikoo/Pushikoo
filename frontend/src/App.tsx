import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LoadingState } from "@/components/common/StateViews";
import { AppLayout } from "@/components/layout/AppLayout";
import { useSessionQuery } from "@/api/hooks";
import { LoginPage } from "@/pages/LoginPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { PluginsPage } from "@/pages/PluginsPage";
import { InstancesPage } from "@/pages/InstancesPage";
import { FlowsPage } from "@/pages/FlowsPage";
import { CronsPage } from "@/pages/CronsPage";
import { ExecutionsPage } from "@/pages/ExecutionsPage";
import { MessagesPage } from "@/pages/MessagesPage";
import { AlertsPage } from "@/pages/AlertsPage";
import { FilesPage } from "@/pages/FilesPage";
import { SystemPage } from "@/pages/SystemPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AuthGuard({ children }: { children: React.ReactNode }) {
  const sessionQuery = useSessionQuery();
  if (sessionQuery.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingState />
      </div>
    );
  }
  if (!sessionQuery.data) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return <Toaster theme={resolvedTheme} position="bottom-right" richColors />;
}

export function App() {
  const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <BrowserRouter basename={basename}>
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
          </BrowserRouter>
          <ThemedToaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
