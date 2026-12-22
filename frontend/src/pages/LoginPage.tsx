import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, KeyRound, Languages, Moon, ShieldCheck, Sun } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { useOidcLoginMutation, useTokenLoginMutation } from "@/api/hooks";
import { isMockMode } from "@/api/client";
import { useTheme } from "@/lib/theme";
import { setAppLocale } from "@/i18n";
import { isServerPage, loginTarget } from "@/lib/loginRedirect";
import { BrandMark } from "@/components/layout/BrandMark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const target = loginTarget(location.search);
  const finish = () => {
    if (target && isServerPage(target)) {
      window.location.assign(target);
    } else {
      navigate(target ?? "/", { replace: true });
    }
  };
  const { resolvedTheme, setTheme } = useTheme();
  const tokenLogin = useTokenLoginMutation();
  const oidcLogin = useOidcLoginMutation();
  const [showToken, setShowToken] = useState(false);

  const schema = z.object({
    token: z.string().trim().min(1, t("login.tokenRequired")),
  });

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { token: "" },
  });

  const handleOidc = async () => {
    try {
      await oidcLogin.mutateAsync(target ?? "/");
      finish();
    } catch {
      toast.add({ title: t("login.oidcFailed"), type: "error" });
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await tokenLogin.mutateAsync(values.token);
      finish();
    } catch {
      form.setError("token", { message: t("login.invalidToken") });
    }
  });

  const tokenError = form.formState.errors.token;

  return (
    <div className="auth-surface relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      {/* Floating utility pill */}
      <div className="shadow-card fixed top-5 right-5 flex items-center gap-0.5 rounded-full border border-border/80 bg-card/80 p-1 backdrop-blur-md">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
              />
            }
          >
            <Languages data-icon="inline-start" />
            {i18n.language === "en"
              ? "EN"
              : i18n.language === "ja"
                ? "日本語"
                : "中文"}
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
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 rounded-full text-muted-foreground hover:text-foreground"
          aria-label={t("app.toggleTheme")}
          onClick={() =>
            setTheme(resolvedTheme === "dark" ? "light" : "dark")
          }
        >
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </div>

      <div className="page-enter flex w-full max-w-[390px] flex-col gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl border border-border/70 bg-card/90 shadow-[0_8px_24px_-10px_rgb(0_0_0/0.16)] backdrop-blur-sm">
            <BrandMark className="size-10 rounded-[26%]" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xl font-semibold tracking-[-0.03em]">
              {t("app.name")}
            </span>
            {isMockMode() && (
              <Badge variant="warning">{t("app.mockBadge")}</Badge>
            )}
          </div>
        </div>

        <Card className="gap-0 rounded-2xl bg-card/92 py-0 shadow-[0_16px_40px_-20px_rgb(15_23_42/0.18),0_2px_6px_-2px_rgb(15_23_42/0.05)] backdrop-blur-md dark:shadow-[0_24px_48px_-20px_rgb(0_0_0/0.65)]">
          <CardHeader className="border-b border-border/70 px-6 py-5 text-center">
            <CardTitle className="text-[15px] font-semibold tracking-[-0.015em]">
              {t("login.title")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 p-6">
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                size="lg"
                className="h-10 w-full rounded-xl font-medium"
                disabled={oidcLogin.isPending || tokenLogin.isPending}
                onClick={() => void handleOidc()}
              >
                {oidcLogin.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <ShieldCheck data-icon="inline-start" />
                )}
                {t("login.oidcButton")}
              </Button>
              {isMockMode() && (
                <p className="text-center text-xs text-muted-foreground">
                  {t("login.oidcHint")}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-[11px] font-medium tracking-wide text-muted-foreground">
                {t("login.divider")}
              </span>
              <Separator className="flex-1" />
            </div>

            <form
              onSubmit={(e) => void onSubmit(e)}
              className="flex flex-col gap-4"
            >
              <FieldGroup className="gap-3">
                <Field data-invalid={Boolean(tokenError) || undefined}>
                  <FieldLabel htmlFor="login-token" className="text-xs font-medium text-muted-foreground">
                    {t("login.tokenLabel")}
                  </FieldLabel>
                  <InputGroup className="h-10 rounded-xl bg-background/80">
                    <InputGroupAddon align="inline-start">
                      <KeyRound />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="login-token"
                      type={showToken ? "text" : "password"}
                      autoComplete="off"
                      aria-invalid={Boolean(tokenError) || undefined}
                      placeholder={t("login.tokenPlaceholder")}
                      {...form.register("token")}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        onClick={() => setShowToken((v) => !v)}
                        aria-label={showToken ? "Hide" : "Show"}
                      >
                        {showToken ? <EyeOff /> : <Eye />}
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  {tokenError && <FieldError>{tokenError.message}</FieldError>}
                  {isMockMode() && (
                    <FieldDescription className="text-xs">
                      {t("login.tokenHint")}
                    </FieldDescription>
                  )}
                </Field>
              </FieldGroup>

              <Button
                type="submit"
                variant="outline"
                size="lg"
                className="h-10 w-full rounded-xl font-medium"
                disabled={tokenLogin.isPending || oidcLogin.isPending}
              >
                {tokenLogin.isPending && <Spinner data-icon="inline-start" />}
                {t("login.tokenSubmit")}
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="px-4 text-center text-xs text-muted-foreground/80">
          {t("login.securityNote")}
        </p>
      </div>
    </div>
  );
}
