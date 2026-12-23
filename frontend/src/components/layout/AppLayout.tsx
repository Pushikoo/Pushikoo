import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bell,
  Boxes,
  Clock,
  FlaskConical,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  Puzzle,
  Search,
  Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  LanguageSwitcher,
  ThemeSwitcher,
} from "@/components/common/ThemeLanguageControls";
import { BrandMark } from "./BrandMark";
import {
  useInstancesQuery,
  useLogoutMutation,
  useSummaryQuery,
  useSystemSettingsQuery,
} from "@/api/hooks";
import { isMockMode } from "@/api/client";
import { cn } from "@/lib/utils";

const CommandPalette = lazy(() =>
  import("./CommandPalette").then((m) => ({ default: m.CommandPalette })),
);

interface NavItem {
  to: string;
  labelKey: string;
  icon: React.ComponentType;
  badgeCount?: number;
  badgeTone?: "warning" | "destructive";
  badgeTooltip?: string;
  end?: boolean;
}

const NARROW_DESKTOP_BREAKPOINT = 1024;

function readSidebarDefaultOpen(): boolean {
  if (
    typeof window !== "undefined" &&
    window.innerWidth > 0 &&
    window.innerWidth < NARROW_DESKTOP_BREAKPOINT
  ) {
    return false;
  }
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

function getShortcutLabel(): string {
  if (typeof navigator === "undefined") return "Ctrl K";
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    "";
  return /mac|iphone|ipad|ipod/i.test(platform) ? "⌘K" : "Ctrl K";
}

function AppSidebar({
  groups,
  onLogout,
  versionText,
}: {
  groups: { titleKey: string; items: NavItem[] }[];
  onLogout: () => void;
  versionText: string;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const { setOpenMobile, state } = useSidebar();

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
          className="flex min-h-9 items-center gap-2.5 rounded-md px-1.5 py-1 transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:min-h-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0"
          aria-label={t("app.name")}
        >
          <BrandMark className="size-7 shrink-0" />
          <span className="truncate text-base leading-tight font-semibold tracking-[-0.02em] text-foreground transition-[width,opacity] duration-200 group-data-[collapsible=icon]:w-0 group-data-[collapsible=icon]:opacity-0">
            {t("app.name")}
          </span>
        </NavLink>
      </SidebarHeader>

      <SidebarContent className="gap-0 pt-1">
        {groups.map((group) => (
          <SidebarGroup key={group.titleKey} className="px-2 py-1.5">
            <SidebarGroupLabel className="px-2 text-2xs font-medium text-muted-foreground">
              {t(group.titleKey)}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(item);
                  const showBadge = Boolean(item.badgeCount && item.badgeCount > 0);
                  const badgeToneClass =
                    item.badgeTone === "destructive"
                      ? "bg-destructive/12 text-destructive ring-destructive/25"
                      : "bg-warning-subtle text-warning-subtle-foreground ring-warning/25";
                  const badgeEl = showBadge ? (
                    <SidebarMenuBadge
                      aria-label={item.badgeTooltip}
                      className={cn(
                        "rounded-full px-1.5 text-2xs font-semibold ring-1 ring-inset tabular-nums group-data-[collapsible=icon]:hidden",
                        badgeToneClass,
                      )}
                    >
                      {item.badgeCount}
                    </SidebarMenuBadge>
                  ) : null;

                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={
                          showBadge && item.badgeTooltip
                            ? `${t(item.labelKey)} — ${item.badgeTooltip}`
                            : t(item.labelKey)
                        }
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
                      {showBadge && item.badgeTooltip ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <SidebarMenuBadge
                                aria-label={item.badgeTooltip}
                                className={cn(
                                  "pointer-events-auto cursor-default rounded-full px-1.5 text-2xs font-semibold ring-1 ring-inset tabular-nums group-data-[collapsible=icon]:hidden",
                                  badgeToneClass,
                                )}
                              />
                            }
                          >
                            {item.badgeCount}
                          </TooltipTrigger>
                          <TooltipContent side="right">
                            {item.badgeTooltip}
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        badgeEl
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="gap-1.5 border-t border-sidebar-border/80 p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={
                state === "collapsed"
                  ? `${t("app.logout")} (${versionText})`
                  : t("app.logout")
              }
              className="text-sidebar-foreground hover:bg-foreground/[0.045] hover:text-foreground"
              onClick={onLogout}
            >
              <LogOut />
              <span>{t("app.logout")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="px-2 pb-0.5 text-2xs text-muted-foreground tabular-nums group-data-[collapsible=icon]:hidden">
          {versionText}
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

export function AppLayout() {
  const { t } = useTranslation();
  const navigate = useNavigate();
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
  const summaryQuery = useSummaryQuery();
  const systemQuery = useSystemSettingsQuery();
  const pushDryRun = Boolean(systemQuery.data?.push_dry_run);

  const needsFixCount =
    instancesQuery.data?.filter((i) => i.needs_config_fix).length ?? 0;
  const failedItemsCount = summaryQuery.data?.items_failed ?? 0;
  const uncertainItemsCount = summaryQuery.data?.items_uncertain ?? 0;
  const attentionCount = failedItemsCount + uncertainItemsCount;

  const groups: { titleKey: string; items: NavItem[] }[] = [
    {
      titleKey: "nav.groupOverview",
      items: [
        { to: "/", labelKey: "nav.overview", icon: LayoutDashboard, end: true },
      ],
    },
    {
      titleKey: "nav.groupPlugins",
      items: [
        { to: "/plugins", labelKey: "nav.plugins", icon: Puzzle },
        {
          to: "/instances",
          labelKey: "nav.instances",
          icon: Boxes,
          badgeCount: needsFixCount,
          badgeTone: "warning",
          badgeTooltip:
            needsFixCount > 0
              ? t("nav.instancesNeedsFixTooltip", { count: needsFixCount })
              : undefined,
        },
      ],
    },
    {
      titleKey: "nav.groupSync",
      items: [
        { to: "/flows", labelKey: "nav.flows", icon: GitBranch },
        { to: "/crons", labelKey: "nav.crons", icon: Clock },
        {
          to: "/executions",
          labelKey: "nav.executions",
          icon: Activity,
          badgeCount: attentionCount,
          badgeTone: failedItemsCount > 0 ? "destructive" : "warning",
          badgeTooltip:
            attentionCount > 0
              ? t("nav.executionsAttentionTooltip", {
                  failed: failedItemsCount,
                  uncertain: uncertainItemsCount,
                })
              : undefined,
        },
      ],
    },
    {
      titleKey: "nav.groupData",
      items: [
        { to: "/messages", labelKey: "nav.messages", icon: MessageSquareText },
        { to: "/files", labelKey: "nav.files", icon: FolderOpen },
      ],
    },
    {
      titleKey: "nav.groupOps",
      items: [
        { to: "/alerts", labelKey: "nav.alerts", icon: Bell },
        { to: "/system", labelKey: "nav.system", icon: Settings },
      ],
    },
  ];

  const handleLogout = async () => {
    await logout.mutateAsync();
    navigate("/login", { replace: true });
  };

  const frontendVersion = import.meta.env.VITE_APP_VERSION || "dev";
  const backendVersion = systemQuery.data?.capabilities.host_version;
  const versionText = backendVersion
    ? t("app.versionSummary", {
        frontend: frontendVersion,
        backend: backendVersion,
      })
    : t("app.versionFrontendOnly", { frontend: frontendVersion });
  const shortcutLabel = getShortcutLabel();

  return (
    <SidebarProvider defaultOpen={readSidebarDefaultOpen()}>
      <AppSidebar
        groups={groups}
        onLogout={() => void handleLogout()}
        versionText={versionText}
      />

      <SidebarInset className="min-w-0 overflow-hidden md:shadow-none">
        <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-3 lg:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger
              className="-ml-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("app.toggleSidebar")}
            />
          </div>

          <div className="flex items-center gap-1.5">
            {isMockMode() && (
              <Badge variant="warning" className="mr-1 px-2.5">
                {t("app.mockBadge")}
              </Badge>
            )}

            <Button
              variant="outline"
              size="sm"
              className="hidden h-8 min-w-44 justify-between gap-3 rounded-md bg-muted/40 px-2.5 text-xs font-normal text-muted-foreground hover:bg-muted/75 sm:inline-flex"
              onClick={() => setCommandOpen(true)}
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="size-3.5" />
                <span>{t("command.trigger")}</span>
              </span>
              <Kbd className="bg-background text-2xs">{shortcutLabel}</Kbd>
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

            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </header>

        {pushDryRun && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning-subtle/85 px-4 py-2 text-xs text-warning-subtle-foreground lg:px-6"
          >
            <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">{t("system.dryRunBanner")}</span>
            <NavLink
              to="/system"
              className="font-medium underline underline-offset-2 hover:opacity-80"
            >
              {t("system.dryRunBannerAction")} →
            </NavLink>
          </div>
        )}

        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-6 lg:px-8">
          <div className="flex flex-1 flex-col">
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
