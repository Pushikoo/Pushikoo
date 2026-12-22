import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bell,
  Boxes,
  Check,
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
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="px-2 pt-2.5 pb-1">
        <NavLink
          to="/"
          onClick={() => setOpenMobile(false)}
          className="group/brand flex min-h-9 items-center gap-2.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:min-h-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0"
          aria-label={t("app.name")}
        >
          <BrandMark className="size-7 shrink-0 rounded-[26%] transition-transform duration-200 group-hover/brand:scale-[1.03]" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden transition-[width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[collapsible=icon]:w-0 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:opacity-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 text-[15px] leading-tight font-semibold tracking-[-0.025em] text-foreground">
                {t("app.name")}
              </span>
              <span className="shrink-0 rounded-md border border-sidebar-border bg-background/75 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground tabular-nums">
                v{appVersion}
              </span>
            </div>
            {isMockMode() && (
              <Badge variant="warning" className="h-4 w-fit px-1.5 text-[9.5px] leading-none">
                {t("app.mockBadge")}
              </Badge>
            )}
          </div>
        </NavLink>
      </SidebarHeader>

      <SidebarContent className="gap-0 pt-1">
        {groups.map((group) => (
          <SidebarGroup key={group.titleKey} className="px-2 py-1.5">
            <SidebarGroupLabel className="px-2 text-[10.5px] font-semibold tracking-[0.06em] uppercase text-muted-foreground/80">
              {t(group.titleKey)}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(item);
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={t(item.labelKey)}
                        className={
                          active
                            ? "border-border bg-sidebar-accent font-medium text-sidebar-accent-foreground [&_svg]:text-primary"
                            : "text-sidebar-foreground hover:bg-foreground/[0.045] hover:text-foreground"
                        }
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
                        <SidebarMenuBadge className="rounded-full bg-warning-subtle px-1.5 text-[10.5px] font-semibold text-warning-subtle-foreground ring-1 ring-inset ring-warning/25 tabular-nums group-data-[collapsible=icon]:hidden">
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

      <SidebarFooter className="border-t border-sidebar-border/80 p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={t("app.logout")}
              className="text-sidebar-foreground hover:bg-foreground/[0.045] hover:text-foreground"
              onClick={onLogout}
            >
              <LogOut />
              <span>{t("app.logout")}</span>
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

      <SidebarInset className="min-w-0 overflow-hidden md:shadow-none">
        <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/90 px-3 backdrop-blur-md lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <SidebarTrigger className="-ml-0.5 text-muted-foreground hover:text-foreground" aria-label={t("app.toggleSidebar")} />
            <Separator orientation="vertical" className="h-4" />
            <Breadcrumb>
              <BreadcrumbList>
                {currentGroupKey && location.pathname !== "/" && (
                  <>
                    <BreadcrumbItem className="hidden sm:inline-flex">
                      <BreadcrumbLink render={<Link to="/" />} className="text-muted-foreground hover:text-foreground">
                        {t("app.name")}
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden sm:inline-flex" />
                  </>
                )}
                <BreadcrumbItem>
                  <BreadcrumbPage className="font-medium tracking-tight">
                    {t(currentLabelKey)}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>

        <div className="flex items-center gap-1.5">
            {/* Command palette trigger */}
            <Button
              variant="outline"
              size="sm"
              className="hidden h-8 min-w-44 justify-between gap-3 rounded-lg bg-muted/40 px-2.5 text-xs font-normal text-muted-foreground shadow-none hover:bg-muted/75 sm:inline-flex"
              onClick={() => setCommandOpen(true)}
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="size-3.5" />
                <span>{t("command.trigger")}</span>
              </span>
              <Kbd className="bg-background text-[10px]">⌘K</Kbd>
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

            <Separator orientation="vertical" className="mx-1 hidden h-4 sm:block" />

            {/* Language switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("app.switchLanguage")}
                    className="h-8 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground"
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
              <DropdownMenuContent align="end" className="min-w-36">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("zh")}
                    className="justify-between"
                  >
                    <span>简体中文</span>
                    {i18n.language === "zh" && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("ja")}
                    className="justify-between"
                  >
                    <span>日本語</span>
                    {i18n.language === "ja" && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setAppLocale("en")}
                    className="justify-between"
                  >
                    <span>English</span>
                    {i18n.language === "en" && <Check className="size-3.5 text-primary" />}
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
                    className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
                    aria-label={t("app.toggleTheme")}
                  />
                }
              >
                {resolvedTheme === "dark" ? <Moon /> : <Sun />}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-36">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setTheme("light")}
                    className="justify-between"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Sun />
                      {t("app.themeLight")}
                    </span>
                    {theme === "light" && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setTheme("dark")}
                    className="justify-between"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Moon />
                      {t("app.themeDark")}
                    </span>
                    {theme === "dark" && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setTheme("system")}
                    className="justify-between"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Monitor />
                      {t("app.themeSystem")}
                    </span>
                    {theme === "system" && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {pushDryRun && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-warning-subtle/85 px-4 py-2 text-xs text-warning-subtle-foreground lg:px-6"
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

        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-6 lg:px-8">
          <div key={location.pathname} className="page-enter flex flex-1 flex-col">
            <Outlet />
          </div>
        </div>
      </SidebarInset>

      {commandOpen && (
        <Suspense fallback={null}>
          <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
        </Suspense>
      )}
    </SidebarProvider>
  );
}
