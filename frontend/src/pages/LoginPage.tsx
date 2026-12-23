import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { ApiError } from "@/api/errors";
import { useOidcLoginMutation, useTokenLoginMutation } from "@/api/hooks";
import { isMockMode } from "@/api/client";
import { isServerPage, loginTarget } from "@/lib/loginRedirect";
import { BrandMark } from "@/components/layout/BrandMark";
import {
  LanguageSwitcher,
  ThemeSwitcher,
} from "@/components/common/ThemeLanguageControls";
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
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";

export function LoginPage() {
  const { t } = useTranslation();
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
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        form.setError("token", { message: t("login.invalidToken") });
      } else {
        const detail =
          err instanceof ApiError
            ? `HTTP ${err.status}`
            : err instanceof Error && err.message
              ? err.message
              : t("common.unknown");
        form.setError("token", {
          message: t("login.networkError", { detail }),
        });
      }
    }
  });

  const tokenError = form.formState.errors.token;

  return (
    <div className="auth-surface relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="shadow-card fixed top-5 right-5 flex items-center gap-0.5 rounded-full border border-border bg-card p-1">
        <LanguageSwitcher className="h-7 rounded-full" />
        <ThemeSwitcher className="size-7 rounded-full" />
      </div>

      <div className="flex w-full max-w-[390px] flex-col gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <BrandMark className="size-11 rounded-lg" />
          <div className="flex items-center gap-2">
            <span className="text-xl font-semibold tracking-[-0.02em]">
              {t("app.name")}
            </span>
            {isMockMode() && (
              <Badge variant="warning">{t("app.mockBadge")}</Badge>
            )}
          </div>
        </div>

        <Card className="gap-0 rounded-lg py-0">
          <CardHeader className="border-b border-border/70 px-6 py-4 text-center">
            <CardTitle className="text-base font-medium">
              {t("login.title")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 p-6">
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                size="lg"
                className="w-full"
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
              <span className="text-2xs font-medium text-muted-foreground">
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
                  <FieldLabel
                    htmlFor="login-token"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    {t("login.tokenLabel")}
                  </FieldLabel>
                  <InputGroup className="h-10 rounded-md bg-background">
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
                        aria-label={
                          showToken
                            ? t("app.passwordHide")
                            : t("app.passwordShow")
                        }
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
                className="w-full"
                disabled={tokenLogin.isPending || oidcLogin.isPending}
              >
                {tokenLogin.isPending && <Spinner data-icon="inline-start" />}
                {t("login.tokenSubmit")}
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="px-4 text-center text-xs text-muted-foreground">
          {t("login.securityNote")}
        </p>
      </div>
    </div>
  );
}
