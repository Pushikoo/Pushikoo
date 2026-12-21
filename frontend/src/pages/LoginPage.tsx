import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, KeyRound, Languages, Moon, ShieldCheck, Sun } from "lucide-react";
import { toast } from "sonner";
import { useOidcLoginMutation, useTokenLoginMutation } from "@/api/hooks";
import { isMockMode } from "@/api/client";
import { useTheme } from "@/lib/theme";
import { setAppLocale } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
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
      await oidcLogin.mutateAsync();
      navigate("/", { replace: true });
    } catch {
      toast.error(t("login.oidcFailed"));
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await tokenLogin.mutateAsync(values.token);
      navigate("/", { replace: true });
    } catch {
      form.setError("token", { message: t("login.invalidToken") });
    }
  });

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4 py-10 relative">
      {/* Top-right utility toggles */}
      <div className="absolute top-4 right-4 flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setAppLocale(i18n.language === "en" ? "zh" : "en")}
        >
          <Languages className="h-4 w-4" />
          {i18n.language === "en" ? "中文" : "EN"}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("app.toggleTheme")}
          onClick={() =>
            setTheme(resolvedTheme === "dark" ? "light" : "dark")
          }
        >
          {resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </Button>
      </div>

      <div className="w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground text-lg font-bold shadow-sm">
            P
          </div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold tracking-tight">
              {t("app.name")}
            </span>
            {isMockMode() && (
              <Badge variant="warning" className="text-[10px]">
                {t("app.mockBadge")}
              </Badge>
            )}
          </div>
        </div>

        <Card>
          <CardHeader className="space-y-1 text-center pb-4">
            <CardTitle className="text-xl">{t("login.title")}</CardTitle>
            <CardDescription>{t("login.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* OIDC SSO */}
            <div className="space-y-1.5">
              <Button
                type="button"
                className="w-full h-10"
                disabled={oidcLogin.isPending || tokenLogin.isPending}
                onClick={() => void handleOidc()}
              >
                <ShieldCheck className="h-4 w-4" />
                {t("login.oidcButton")}
              </Button>
              {isMockMode() && (
                <p className="text-[11px] text-center text-muted-foreground">
                  {t("login.oidcHint")}
                </p>
              )}
            </div>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-card px-2.5 text-muted-foreground">
                  {t("login.divider")}
                </span>
              </div>
            </div>

            {/* Static token form */}
            <form onSubmit={(e) => void onSubmit(e)} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="login-token">{t("login.tokenLabel")}</Label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="login-token"
                    type={showToken ? "text" : "password"}
                    autoComplete="off"
                    placeholder={t("login.tokenPlaceholder")}
                    className="pl-9 pr-9"
                    {...form.register("token")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                    aria-label={showToken ? "Hide" : "Show"}
                  >
                    {showToken ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {form.formState.errors.token && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.token.message}
                  </p>
                )}
                {isMockMode() && (
                  <p className="text-[11px] text-muted-foreground">
                    {t("login.tokenHint")}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                variant="outline"
                className="w-full h-9"
                disabled={tokenLogin.isPending || oidcLogin.isPending}
              >
                {t("login.tokenSubmit")}
              </Button>
            </form>

            <p className="text-[11px] text-center text-muted-foreground pt-1">
              {t("login.securityNote")}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
