import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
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
  MessageSquareText,
  Monitor,
  Moon,
  Puzzle,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { BrandMark } from "./BrandMark";
import { useTheme } from "@/lib/theme";
import { setAppLocale } from "@/i18n";
import {
  useFlowItemsQuery,
  useInstancesQuery,
  useLogoutMutation,
  useSystemSettingsQuery,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";

const CommandPalette = lazy(() =>
  import("./CommandPalette").then((m) => ({ default: m.CommandPalette })),
);

interface NavItem {
  to: string;
  labelKey: string;
  icon: React.ComponentType;
  badgeCount?: number;
  end?: boolean;
}

function readSidebarDefaultOpen(): boolean {
  try {
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith("sidebar_state="));
    if (match) return match.split("=")[1] === "true";
  } catch {
    // ignore
  }
  return true;
}

function AppSidebar({
  groups,
  onLogout,
  appVersion,
}: {
  groups: { titleKey: string; items: NavItem[] }[];
  onLogout: () => void;
  appVersion: string;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const { setOpenMobile } = useSidebar();

  const isRouteActive = (item: NavItem) =>
    item.end
      ? location.pathname === "/"
      : location.pathname === item.to ||
        location.pathname.startsWith(`${item.to}/`);

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip={t("app.name")}
              render={<NavLink to="/" onClick={() => setOpenMobile(false)} />}
            >
              <BrandMark />
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="truncate font-semibold tracking-tight">
                  {t("app.name")}
                </span>
                {isMockMode() && (
                  <Badge variant="warning">{t("app.mockBadge")}</Badge>
                )}
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.titleKey}>
            <SidebarGroupLabel>{t(group.titleKey)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(item);
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={t(item.labelKey)}
                        render={
                          <NavLink
                            to={item.to}
                            end={item.end}
                            onClick={() => setOpenMobile(false)}
                          />
                        }
                      >
                        <Icon />
                        <span>{t(item.labelKey)}</span>
                      </SidebarMenuButton>
                      {item.badgeCount && item.badgeCount > 0 ? (
                        <SidebarMenuBadge className="bg-warning-subtle text-warning-subtle-foreground tabular-nums">
                          {item.badgeCount}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={t("app.logout")}
              onClick={onLogout}
            >
              <LogOut />
              <span>{t("app.logout")}</span>
              <span className="ml-auto text-[11px] font-mono text-muted-foreground tabular-nums group-data-[collapsible=icon]:hidden">
                v{appVersion}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

export function AppLayout() {
  const { t, i18n } = useTranslation();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const logout = useLogoutMutation();
  const [commandOpen, setCommandOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  // Resolve current breadcrumb
  let currentGroupKey: string | null = null;
  let currentLabelKey = "nav.overview";
  for (const group of groups) {
    for (const item of group.items) {
      const matched = item.end
        ? location.pathname === "/"
        : location.pathname === item.to ||
          location.pathname.startsWith(`${item.to}/`);
      if (matched) {
        currentGroupKey = group.titleKey;
        currentLabelKey = item.labelKey;
      }
    }
  }

  const handleLogout = async () => {
    await logout.mutateAsync();
    navigate("/login", { replace: true });
  };

  const appVersion = import.meta.env.VITE_APP_VERSION || "1.0.0";

  return (
    <SidebarProvider defaultOpen={readSidebarDefaultOpen()}>
      <AppSidebar
        groups={groups}
        onLogout={() => void handleLogout()}
        appVersion={appVersion}
      />

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-3 backdrop-blur-sm lg:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ml-0.5" aria-label={t("app.toggleSidebar")} />
            <Separator orientation="vertical" className="mr-1 h-4" />
            <Breadcrumb>
              <BreadcrumbList>
                {currentGroupKey && location.pathname !== "/" && (
                  <>
                    <BreadcrumbItem className="hidden sm:inline-flex">
                      <BreadcrumbLink render={<Link to="/" />}>
                        {t("app.name")}
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden sm:inline-flex" />
                  </>
                )}
                <BreadcrumbItem>
                  <BreadcrumbPage>{t(currentLabelKey)}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          <div className="flex items-center gap-1">
            {/* Command palette trigger */}
            <Button
              variant="outline"
              size="sm"
              className="hidden h-7 gap-2 px-2.5 text-xs font-normal text-muted-foreground sm:inline-flex"
              onClick={() => setCommandOpen(true)}
            >
              <Search data-icon="inline-start" />
              <span>{t("command.trigger")}</span>
              <Kbd className="ml-1">⌘K</Kbd>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="sm:hidden"
              aria-label={t("command.title")}
              onClick={() => setCommandOpen(true)}
            >
              <Search />
            </Button>

            {/* Language switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("app.switchLanguage")}
                    className="h-7 px-2 text-xs"
                  />
                }
              >
                <Languages data-icon="inline-start" />
                <span className="hidden sm:inline">
                  {i18n.language === "en"
                    ? "EN"
                    : i18n.language === "ja"
                      ? "日本語"
                      : "中文"}
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("zh")}
                    className={i18n.language === "zh" ? "font-semibold" : undefined}
                  >
                    简体中文
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("ja")}
                    className={i18n.language === "ja" ? "font-semibold" : undefined}
                  >
                    日本語
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("en")}
                    className={i18n.language === "en" ? "font-semibold" : undefined}
                  >
                    English
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Theme switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("app.toggleTheme")}
                  />
                }
              >
                {resolvedTheme === "dark" ? <Moon /> : <Sun />}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setTheme("light")}
                    className={theme === "light" ? "font-semibold" : undefined}
                  >
                    <Sun />
                    {t("app.themeLight")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setTheme("dark")}
                    className={theme === "dark" ? "font-semibold" : undefined}
                  >
                    <Moon />
                    {t("app.themeDark")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setTheme("system")}
                    className={theme === "system" ? "font-semibold" : undefined}
                  >
                    <Monitor />
                    {t("app.themeSystem")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {pushDryRun && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/35 bg-warning-subtle px-4 py-1.5 text-xs text-warning-subtle-foreground lg:px-6"
          >
            <div className="flex items-center gap-2 font-medium">
              <FlaskConical className="size-3.5 shrink-0" />
              <span>{t("system.dryRunBanner")}</span>
            </div>
            <NavLink
              to="/system"
              className="font-medium underline underline-offset-2 hover:opacity-80"
            >
              {t("system.dryRunBannerAction")}
            </NavLink>
          </div>
        )}

        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-5 lg:px-7">
          <div key={location.pathname} className="page-enter flex flex-1 flex-col">
            <Outlet />
          </div>
        </main>
      </SidebarInset>

      {commandOpen && (
        <Suspense fallback={null}>
          <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
        </Suspense>
      )}
    </SidebarProvider>
  );
}
