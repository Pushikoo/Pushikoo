import { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bell,
  Boxes,
  Clock,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Monitor,
  Moon,
  Puzzle,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/lib/theme";
import { setAppLocale } from "@/i18n";
import {
  useFlowItemsQuery,
  useInstancesQuery,
  useLogoutMutation,
  useSystemSettingsQuery,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";

interface NavItem {
  to: string;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
  end?: boolean;
}

export function AppLayout() {
  const { t, i18n } = useTranslation();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const navigate = useNavigate();
  const logout = useLogoutMutation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const instancesQuery = useInstancesQuery();
  const itemsQuery = useFlowItemsQuery();
  const systemQuery = useSystemSettingsQuery();
  const pushDryRun = Boolean(systemQuery.data?.push_dry_run);

  const needsFixCount =
    instancesQuery.data?.filter((i) => i.needs_config_fix).length ?? 0;
  const attentionCount =
    itemsQuery.data?.filter(
      (i) => i.status === "uncertain" || i.status === "failed",
    ).length ?? 0;

  const groups: { titleKey: string; items: NavItem[] }[] = [
    {
      titleKey: "nav.groupMonitor",
      items: [
        { to: "/", labelKey: "nav.overview", icon: LayoutDashboard, end: true },
        { to: "/plugins", labelKey: "nav.plugins", icon: Puzzle },
        {
          to: "/instances",
          labelKey: "nav.instances",
          icon: Boxes,
          badgeCount: needsFixCount,
        },
      ],
    },
    {
      titleKey: "nav.groupPipeline",
      items: [
        { to: "/flows", labelKey: "nav.flows", icon: GitBranch },
        { to: "/crons", labelKey: "nav.crons", icon: Clock },
        {
          to: "/executions",
          labelKey: "nav.executions",
          icon: Activity,
          badgeCount: attentionCount,
        },
      ],
    },
    {
      titleKey: "nav.groupData",
      items: [
        { to: "/messages", labelKey: "nav.messages", icon: MessageSquareText },
        { to: "/alerts", labelKey: "nav.alerts", icon: Bell },
        { to: "/files", labelKey: "nav.files", icon: FolderOpen },
        { to: "/system", labelKey: "nav.system", icon: Settings },
      ],
    },
  ];

  const handleLogout = async () => {
    await logout.mutateAsync();
    navigate("/login", { replace: true });
  };

  const appVersion = import.meta.env.VITE_APP_VERSION || "1.0.0";

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand */}
      <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-4">
        <NavLink
          to="/"
          className="flex items-center gap-2.5 min-w-0"
          onClick={() => setMobileOpen(false)}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground font-bold text-sm shrink-0">
            P
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-sm tracking-tight text-foreground truncate">
                {t("app.name")}
              </span>
              {isMockMode() && (
                <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                  {t("app.mockBadge")}
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              {t("app.tagline")}
            </p>
          </div>
        </NavLink>
        <Button
          variant="ghost"
          size="icon-sm"
          className="lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label={t("app.closeMenu")}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group.titleKey} className="space-y-1">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
              {t(group.titleKey)}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                      isActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                        : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate flex-1">{t(item.labelKey)}</span>
                  {item.badgeCount && item.badgeCount > 0 ? (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-warning/25 px-1.5 text-[11px] font-semibold text-foreground dark:text-warning">
                      {item.badgeCount}
                    </span>
                  ) : null}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="border-t border-sidebar-border p-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">
          {t("app.version", { version: appVersion })}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => void handleLogout()}
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{t("app.logout")}</span>
        </Button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-sidebar-border bg-sidebar sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 max-w-[82vw] bg-sidebar border-r border-sidebar-border h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/95 backdrop-blur px-4 lg:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="icon-sm"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label={t("app.openMenu")}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="text-sm font-medium text-foreground lg:hidden">
              {t("app.name")}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Language switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("app.switchLanguage")}
                  className="h-8 gap-1.5 px-2.5 text-xs"
                >
                  <Languages className="h-4 w-4" />
                  <span className="hidden sm:inline">
                    {i18n.language === "en" ? "EN" : "中文"}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={() => setAppLocale("zh")}
                  className={cn(i18n.language === "zh" && "font-semibold")}
                >
                  简体中文
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setAppLocale("en")}
                  className={cn(i18n.language === "en" && "font-semibold")}
                >
                  English
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Theme switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("app.toggleTheme")}
                >
                  {resolvedTheme === "dark" ? (
                    <Moon className="h-4 w-4" />
                  ) : (
                    <Sun className="h-4 w-4" />
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={() => setTheme("light")}
                  className={cn(theme === "light" && "font-semibold")}
                >
                  <Sun className="h-4 w-4" />
                  {t("app.themeLight")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setTheme("dark")}
                  className={cn(theme === "dark" && "font-semibold")}
                >
                  <Moon className="h-4 w-4" />
                  {t("app.themeDark")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setTheme("system")}
                  className={cn(theme === "system" && "font-semibold")}
                >
                  <Monitor className="h-4 w-4" />
                  {t("app.themeSystem")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {pushDryRun && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning/15 px-4 py-2 text-xs text-foreground lg:px-6"
          >
            <div className="flex items-center gap-2 font-medium">
              <FlaskConical className="h-4 w-4 shrink-0 text-warning" />
              <span>{t("system.dryRunBanner")}</span>
            </div>
            <NavLink
              to="/system"
              className="underline underline-offset-2 font-medium hover:opacity-80"
            >
              {t("system.dryRunBannerAction")}
            </NavLink>
          </div>
        )}

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 py-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
