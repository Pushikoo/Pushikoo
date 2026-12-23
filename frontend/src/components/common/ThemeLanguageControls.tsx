import { useTranslation } from "react-i18next";
import { Check, Languages, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setAppLocale, type AppLocale } from "@/i18n";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const LOCALE_BADGE: Record<AppLocale, string> = {
  zh: "中",
  en: "EN",
  ja: "日",
};

function currentLocale(lang: string): AppLocale {
  if (lang.startsWith("en")) return "en";
  if (lang.startsWith("ja")) return "ja";
  return "zh";
}

export function LanguageSwitcher({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const active = currentLocale(i18n.language);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("app.switchLanguage")}
            className={cn(
              "h-8 w-14 justify-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground",
              className,
            )}
          />
        }
      >
        <Languages className="size-3.5 shrink-0" />
        <span className="w-4 text-center font-medium">
          {LOCALE_BADGE[active]}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => setAppLocale("zh")}
            className="justify-between"
          >
            <span>简体中文</span>
            {active === "zh" && <Check className="size-3.5 text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => setAppLocale("ja")}
            className="justify-between"
          >
            <span>日本語</span>
            {active === "ja" && <Check className="size-3.5 text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => setAppLocale("en")}
            className="justify-between"
          >
            <span>English</span>
            {active === "en" && <Check className="size-3.5 text-primary" />}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ThemeSwitcher({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { theme, resolvedTheme, setTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(
              "size-8 rounded-md text-muted-foreground hover:text-foreground",
              className,
            )}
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
  );
}
