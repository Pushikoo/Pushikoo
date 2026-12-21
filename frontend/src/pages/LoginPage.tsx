import { useState } from "react";
import { useNavigate } from "react-router-dom";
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
import { BrandMark } from "@/components/layout/BrandMark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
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
      toast.add({ title: t("login.oidcFailed"), type: "error" });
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

  const tokenError = form.formState.errors.token;

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div className="fixed top-4 right-4 flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setAppLocale(i18n.language === "en" ? "zh" : "en")}
        >
          <Languages data-icon="inline-start" />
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
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </div>

      <div className="page-enter flex w-full max-w-sm flex-col gap-5">
        <div className="flex flex-col items-center gap-2.5 text-center">
          <BrandMark className="size-10 rounded-lg [&_svg]:size-5" />
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold tracking-tight">
              {t("app.name")}
            </span>
            {isMockMode() && (
              <Badge variant="warning">{t("app.mockBadge")}</Badge>
            )}
          </div>
        </div>

        <Card>
          <CardHeader className="text-center">
            <CardTitle>{t("login.title")}</CardTitle>
            <CardDescription>{t("login.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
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
              <span className="text-xs text-muted-foreground">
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
                  <FieldLabel htmlFor="login-token">
                    {t("login.tokenLabel")}
                  </FieldLabel>
                  <InputGroup>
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
                    <FieldDescription>{t("login.tokenHint")}</FieldDescription>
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

            <p className="text-center text-xs text-muted-foreground">
              {t("login.securityNote")}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
