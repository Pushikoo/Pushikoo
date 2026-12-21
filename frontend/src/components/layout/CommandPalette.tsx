import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bell,
  Boxes,
  Clock,
  FolderOpen,
  GitBranch,
  Languages,
  LayoutDashboard,
  MessageSquareText,
  Monitor,
  Moon,
  Puzzle,
  Settings,
  Sun,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {
  useFlowsQuery,
  useInstancesQuery,
  usePluginsQuery,
} from "@/api/hooks";
import { useTheme } from "@/lib/theme";
import { setAppLocale } from "@/i18n";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const NAV_COMMANDS = [
  { to: "/", labelKey: "nav.overview", icon: LayoutDashboard },
  { to: "/plugins", labelKey: "nav.plugins", icon: Puzzle },
  { to: "/instances", labelKey: "nav.instances", icon: Boxes },
  { to: "/flows", labelKey: "nav.flows", icon: GitBranch },
  { to: "/crons", labelKey: "nav.crons", icon: Clock },
  { to: "/executions", labelKey: "nav.executions", icon: Activity },
  { to: "/messages", labelKey: "nav.messages", icon: MessageSquareText },
  { to: "/alerts", labelKey: "nav.alerts", icon: Bell },
  { to: "/files", labelKey: "nav.files", icon: FolderOpen },
  { to: "/system", labelKey: "nav.system", icon: Settings },
] as const;

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setTheme } = useTheme();
  const [hasOpened, setHasOpened] = useState(open);

  useEffect(() => {
    if (open) setHasOpened(true);
  }, [open]);

  // Avoid extra fetches before the palette is ever opened
  const pluginsQuery = usePluginsQuery();
  const instancesQuery = useInstancesQuery();
  const flowsQuery = useFlowsQuery();

  const plugins = hasOpened ? (pluginsQuery.data ?? []) : [];
  const instances = hasOpened ? (instancesQuery.data ?? []) : [];
  const flows = hasOpened ? (flowsQuery.data ?? []) : [];

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("command.title")}
      description={t("command.placeholder")}
      className="sm:max-w-lg"
    >
      <Command>
        <CommandInput placeholder={t("command.placeholder")} />
        <CommandList>
          <CommandEmpty>{t("common.noResults")}</CommandEmpty>

          <CommandGroup heading={t("command.groupPages")}>
            {NAV_COMMANDS.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.to}
                  value={`${t(item.labelKey)} ${item.to}`}
                  onSelect={() => go(item.to)}
                >
                  <Icon />
                  <span>{t(item.labelKey)}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>

          {plugins.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t("command.groupPlugins")}>
                {plugins.map((plugin) => (
                  <CommandItem
                    key={plugin.name}
                    value={`plugin ${plugin.name} ${plugin.role}`}
                    onSelect={() =>
                      go(`/plugins?q=${encodeURIComponent(plugin.name)}`)
                    }
                  >
                    <Puzzle />
                    <span className="truncate font-mono text-xs">
                      {plugin.name}
                    </span>
                    <CommandShortcut>{t(`roles.${plugin.role}`)}</CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {instances.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t("command.groupInstances")}>
                {instances.map((inst) => (
                  <CommandItem
                    key={inst.id}
                    value={`instance ${inst.identifier} ${inst.plugin_name}`}
                    onSelect={() =>
                      go(`/instances?q=${encodeURIComponent(inst.identifier)}`)
                    }
                  >
                    <Boxes />
                    <span className="truncate">{inst.identifier}</span>
                    <CommandShortcut className="truncate max-w-44 font-mono">
                      {inst.plugin_name}
                    </CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {flows.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t("command.groupFlows")}>
                {flows.map((flow) => (
                  <CommandItem
                    key={flow.id}
                    value={`flow ${flow.name}`}
                    onSelect={() => go(`/executions?flow=${encodeURIComponent(flow.id)}`)}
                  >
                    <GitBranch />
                    <span className="truncate">{flow.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          <CommandSeparator />
          <CommandGroup heading={t("command.groupPreferences")}>
            <CommandItem
              value="theme light 浅色"
              onSelect={() => {
                setTheme("light");
                onOpenChange(false);
              }}
            >
              <Sun />
              <span>{t("app.themeLight")}</span>
            </CommandItem>
            <CommandItem
              value="theme dark 深色"
              onSelect={() => {
                setTheme("dark");
                onOpenChange(false);
              }}
            >
              <Moon />
              <span>{t("app.themeDark")}</span>
            </CommandItem>
            <CommandItem
              value="theme system 跟随系统"
              onSelect={() => {
                setTheme("system");
                onOpenChange(false);
              }}
            >
              <Monitor />
              <span>{t("app.themeSystem")}</span>
            </CommandItem>
            <CommandItem
              value="language zh 简体中文 中文"
              onSelect={() => {
                setAppLocale("zh");
                onOpenChange(false);
              }}
            >
              <Languages />
              <span>简体中文</span>
            </CommandItem>
            <CommandItem
              value="language ja 日本語 日语"
              onSelect={() => {
                setAppLocale("ja");
                onOpenChange(false);
              }}
            >
              <Languages />
              <span>日本語</span>
            </CommandItem>
            <CommandItem
              value="language en English 英文"
              onSelect={() => {
                setAppLocale("en");
                onOpenChange(false);
              }}
            >
              <Languages />
              <span>English</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
