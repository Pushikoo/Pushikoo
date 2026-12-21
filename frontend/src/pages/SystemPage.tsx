import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Save, Trash2, FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { isNotImplementedError } from "@/api/errors";
import {
  usePruneExecutionsMutation,
  useSaveSystemSettingsMutation,
  useSystemSettingsQuery,
} from "@/api/hooks";
import {
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn, formatBytes } from "@/lib/utils";
import { useState } from "react";

const TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
];

export function SystemPage() {
  const { t } = useTranslation();
  const sysQuery = useSystemSettingsQuery();
  const saveSys = useSaveSystemSettingsMutation();
  const pruneMut = usePruneExecutionsMutation();
  const [pruneOpen, setPruneOpen] = useState(false);

  const schema = z.object({
    http_proxy: z.string(),
    https_proxy: z.string(),
    no_proxy: z.string(),
    article_max_days: z.coerce.number().int().min(1).max(3650),
    getter_list_retry_delays: z
      .string()
      .refine(
        (s) =>
          s
            .split(",")
            .map((x) => x.trim())
            .every((x) => /^\d+$/.test(x) && Number(x) > 0),
        t("system.invalidDelays"),
      ),
    getter_fetch_retries: z.coerce.number().int().min(0).max(20),
    flow_timeout_seconds: z.coerce.number().int().min(30).max(7200),
    warning_retry_max_hours: z.coerce.number().int().min(1).max(168),
    run_on_startup: z.boolean(),
    push_dry_run: z.boolean(),
    timezone: z.string().min(1),
    public_base_url: z
      .string()
      .trim()
      .refine(
        (val) => !val || /^https?:\/\/.+/.test(val),
        t("system.invalidUrl"),
      ),
  });

  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      http_proxy: "",
      https_proxy: "",
      no_proxy: "",
      article_max_days: 180,
      getter_list_retry_delays: "5, 10, 50",
      getter_fetch_retries: 3,
      flow_timeout_seconds: 600,
      warning_retry_max_hours: 24,
      run_on_startup: false,
      push_dry_run: false,
      timezone: "Asia/Shanghai",
      public_base_url: "",
    },
  });

  useEffect(() => {
    if (sysQuery.data) {
      const s = sysQuery.data;
      form.reset({
        http_proxy: s.proxy.http_proxy,
        https_proxy: s.proxy.https_proxy,
        no_proxy: s.proxy.no_proxy,
        article_max_days: s.policy.article_max_days,
        getter_list_retry_delays: s.policy.getter_list_retry_delays.join(", "),
        getter_fetch_retries: s.policy.getter_fetch_retries,
        flow_timeout_seconds: s.policy.flow_timeout_seconds,
        warning_retry_max_hours: s.policy.warning_retry_max_hours,
        run_on_startup: s.policy.run_on_startup,
        push_dry_run: s.push_dry_run,
        timezone: s.timezone,
        public_base_url: s.public_base_url,
      });
    }
  }, [sysQuery.data, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    const delays = values.getter_list_retry_delays
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    try {
      await saveSys.mutateAsync({
        proxy: {
          http_proxy: values.http_proxy.trim(),
          https_proxy: values.https_proxy.trim(),
          no_proxy: values.no_proxy.trim(),
        },
        policy: {
          article_max_days: values.article_max_days,
          getter_list_retry_delays: delays,
          getter_fetch_retries: values.getter_fetch_retries,
          flow_timeout_seconds: values.flow_timeout_seconds,
          warning_retry_max_hours: values.warning_retry_max_hours,
          run_on_startup: values.run_on_startup,
        },
        timezone: values.timezone,
        public_base_url: values.public_base_url.trim(),
        push_dry_run: values.push_dry_run,
      });
      toast.success(t("system.saved"));
    } catch (err) {
      toast.error(
        isNotImplementedError(err)
          ? t("common.notImplementedTitle")
          : t("common.error"),
      );
    }
  });

  const handlePrune = async () => {
    try {
      const res = await pruneMut.mutateAsync();
      toast.success(t("system.pruneSuccess", { count: res.pruned_count }));
      setPruneOpen(false);
    } catch (err) {
      toast.error(
        isNotImplementedError(err)
          ? t("common.notImplementedTitle")
          : t("common.error"),
      );
    }
  };

  if (sysQuery.isLoading) return <LoadingState />;
  if (sysQuery.isError || !sysQuery.data) {
    return (
      <ErrorState
        error={sysQuery.error}
        onRetry={() => void sysQuery.refetch()}
      />
    );
  }

  const caps = sysQuery.data.capabilities;

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-6">
      <PageHeader
        title={t("system.title")}
        description={t("system.subtitle")}
        actions={
          <Button type="submit" size="sm" disabled={saveSys.isPending}>
            <Save className="h-4 w-4" />
            {t("system.saveSettings")}
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Network & Proxy */}
        <Card>
          <CardHeader>
            <CardTitle>{t("system.sectionNetwork")}</CardTitle>
            <CardDescription>{t("system.sectionNetworkDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="http_proxy">{t("system.httpProxy")}</Label>
              <Input
                id="http_proxy"
                placeholder={t("system.proxyPlaceholder")}
                className="font-mono text-xs"
                {...form.register("http_proxy")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="https_proxy">{t("system.httpsProxy")}</Label>
              <Input
                id="https_proxy"
                placeholder={t("system.proxyPlaceholder")}
                className="font-mono text-xs"
                {...form.register("https_proxy")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="no_proxy">{t("system.noProxy")}</Label>
              <Input
                id="no_proxy"
                placeholder={t("system.noProxyPlaceholder")}
                className="font-mono text-xs"
                {...form.register("no_proxy")}
              />
            </div>
          </CardContent>
        </Card>

        {/* Timezone & Public URL */}
        <Card>
          <CardHeader>
            <CardTitle>{t("system.sectionRegion")}</CardTitle>
            <CardDescription>{t("system.sectionRegionDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t("system.timezone")}</Label>
              <Select
                value={form.watch("timezone")}
                onValueChange={(v) => form.setValue("timezone", v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEZONES.map((tz) => (
                    <SelectItem key={tz} value={tz}>
                      <span className="font-mono text-xs">{tz}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="public_base_url">
                {t("system.publicBaseUrl")}
              </Label>
              <Input
                id="public_base_url"
                placeholder={t("system.publicBaseUrlPlaceholder")}
                className="font-mono text-xs"
                {...form.register("public_base_url")}
              />
              {form.formState.errors.public_base_url && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.public_base_url.message}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {t("system.publicBaseUrlDesc")}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Policy */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t("system.sectionPolicy")}</CardTitle>
            <CardDescription>{t("system.sectionPolicyDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="article_max_days">
                {t("system.articleMaxDays")}
              </Label>
              <Input
                id="article_max_days"
                type="number"
                {...form.register("article_max_days")}
              />
              <p className="text-xs text-muted-foreground">
                {t("system.articleMaxDaysDesc")}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="getter_list_retry_delays">
                {t("system.getterListRetryDelays")}
              </Label>
              <Input
                id="getter_list_retry_delays"
                className="font-mono text-xs"
                {...form.register("getter_list_retry_delays")}
              />
              {form.formState.errors.getter_list_retry_delays ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.getter_list_retry_delays.message}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t("system.getterListRetryDelaysDesc")}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="getter_fetch_retries">
                {t("system.getterFetchRetries")}
              </Label>
              <Input
                id="getter_fetch_retries"
                type="number"
                {...form.register("getter_fetch_retries")}
              />
              <p className="text-xs text-muted-foreground">
                {t("system.getterFetchRetriesDesc")}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="flow_timeout_seconds">
                {t("system.flowTimeoutSeconds")}
              </Label>
              <Input
                id="flow_timeout_seconds"
                type="number"
                {...form.register("flow_timeout_seconds")}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="warning_retry_max_hours">
                {t("system.warningRetryMaxHours")}
              </Label>
              <Input
                id="warning_retry_max_hours"
                type="number"
                {...form.register("warning_retry_max_hours")}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 self-start sm:mt-6">
              <div className="space-y-0.5">
                <Label
                  htmlFor="run_on_startup"
                  className="text-sm font-medium cursor-pointer"
                >
                  {t("system.runOnStartup")}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {t("system.runOnStartupDesc")}
                </p>
              </div>
              <Switch
                id="run_on_startup"
                checked={form.watch("run_on_startup")}
                onCheckedChange={(v) => form.setValue("run_on_startup", v)}
              />
            </div>

            <div
              className={cn(
                "flex items-center justify-between gap-3 rounded-lg border px-4 py-3 sm:col-span-2 lg:col-span-3 transition-colors",
                form.watch("push_dry_run")
                  ? "border-warning/60 bg-warning/15"
                  : "bg-muted/20",
              )}
            >
              <div className="flex items-start gap-2.5">
                <FlaskConical
                  className={cn(
                    "h-4 w-4 shrink-0 mt-0.5",
                    form.watch("push_dry_run")
                      ? "text-warning"
                      : "text-muted-foreground",
                  )}
                />
                <div className="space-y-0.5">
                  <Label
                    htmlFor="push_dry_run"
                    className="text-sm font-semibold cursor-pointer"
                  >
                    {t("system.pushDryRun")}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {t("system.pushDryRunDesc")}
                  </p>
                </div>
              </div>
              <Switch
                id="push_dry_run"
                checked={form.watch("push_dry_run")}
                onCheckedChange={(v) => form.setValue("push_dry_run", v)}
              />
            </div>
          </CardContent>
        </Card>

        {/* Capabilities */}
        <Card>
          <CardHeader>
            <CardTitle>{t("system.sectionCapabilities")}</CardTitle>
            <CardDescription>
              {t("system.sectionCapabilitiesDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-muted-foreground">
                  {t("system.capHostVersion")}
                </dt>
                <dd className="font-mono font-medium mt-0.5">
                  {caps.host_version}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("system.capProtocol")}
                </dt>
                <dd className="font-mono font-medium mt-0.5">
                  v{caps.protocol_version}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("system.capBootId")}
                </dt>
                <dd className="font-mono font-medium mt-0.5">
                  {caps.host_boot_id}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("system.capMarkdown")}
                </dt>
                <dd className="font-mono font-medium mt-0.5">
                  {caps.markdown}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("system.capMaxUpload")}
                </dt>
                <dd className="font-mono font-medium mt-0.5">
                  {formatBytes(caps.max_upload_bytes)}
                </dd>
              </div>
              <div className="flex flex-wrap gap-1.5 items-center pt-1">
                <Badge variant={caps.ui_proxy_enabled ? "success" : "muted"}>
                  {t("system.capUiProxy")}
                </Badge>
                <Badge variant={caps.public_url_enabled ? "success" : "muted"}>
                  {t("system.capPublicUrl")}
                </Badge>
              </div>
            </dl>
          </CardContent>
        </Card>

        {/* Maintenance */}
        <Card>
          <CardHeader>
            <CardTitle>{t("system.sectionMaintenance")}</CardTitle>
            <CardDescription>{t("system.pruneDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPruneOpen(true)}
            >
              <Trash2 className="h-4 w-4" />
              {t("system.pruneButton")}
            </Button>
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={pruneOpen}
        onOpenChange={setPruneOpen}
        variant="warning"
        title={t("system.pruneConfirmTitle")}
        description={t("system.pruneConfirmDesc")}
        confirmLabel={t("system.pruneButton")}
        loading={pruneMut.isPending}
        onConfirm={handlePrune}
      />
    </form>
  );
}
