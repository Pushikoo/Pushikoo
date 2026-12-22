import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Cpu, FlaskConical, Globe, Network, Save, SlidersHorizontal, Trash2, Wrench } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { isNotImplementedError } from "@/api/errors";
import {
  usePruneExecutionsMutation,
  useSaveSystemSettingsMutation,
  useSystemSettingsQuery,
} from "@/api/hooks";
import {
  ErrorState,
  PageHeader,
  PageSkeleton,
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { cn, formatBytes } from "@/lib/utils";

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

const TIMEZONE_ITEMS = TIMEZONES.map((tz) => ({ value: tz, label: tz }));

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
    getter_failure_alert_after: z
      .string()
      .refine(
        (s) =>
          s
            .split(",")
            .map((x) => x.trim())
            .every((x) => /^\d+$/.test(x) && Number(x) > 0),
        t("system.invalidCounts"),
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
      getter_failure_alert_after: "5, 10, 50",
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
        getter_failure_alert_after: s.policy.getter_failure_alert_after.join(", "),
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
    const counts = values.getter_failure_alert_after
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
          getter_failure_alert_after: counts,
          getter_fetch_retries: values.getter_fetch_retries,
          flow_timeout_seconds: values.flow_timeout_seconds,
          warning_retry_max_hours: values.warning_retry_max_hours,
          run_on_startup: values.run_on_startup,
        },
        timezone: values.timezone,
        public_base_url: values.public_base_url.trim(),
        push_dry_run: values.push_dry_run,
      });
      toast.add({ title: t("system.saved"), type: "success" });
    } catch (err) {
      toast.add({
        title: isNotImplementedError(err)
          ? t("common.notImplementedTitle")
          : t("common.error"),
        type: "error",
      });
    }
  });

  const handlePrune = async () => {
    try {
      const res = await pruneMut.mutateAsync();
      toast.add({
        title: t("system.pruneSuccess", { count: res.pruned_count }),
        type: "success",
      });
      setPruneOpen(false);
    } catch (err) {
      toast.add({
        title: isNotImplementedError(err)
          ? t("common.notImplementedTitle")
          : t("common.error"),
        type: "error",
      });
    }
  };

  if (sysQuery.isLoading) return <PageSkeleton />;
  if (sysQuery.isError || !sysQuery.data) {
    return (
      <Card className="gap-0 py-0">
        <ErrorState
          error={sysQuery.error}
          onRetry={() => void sysQuery.refetch()}
        />
      </Card>
    );
  }

  const caps = sysQuery.data.capabilities;
  const countsErr = form.formState.errors.getter_failure_alert_after;
  const urlErr = form.formState.errors.public_base_url;
  const dryRunOn = form.watch("push_dry_run");

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="flex flex-col gap-5"
    >
      <PageHeader
        title={t("system.title")}
        actions={
          <Button type="submit" size="sm" disabled={saveSys.isPending}>
            {saveSys.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Save data-icon="inline-start" />
            )}
            {t("system.saveSettings")}
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Network & Proxy */}
        <Card className="gap-0 py-0">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <Network className="size-4 text-muted-foreground" />
              {t("system.sectionNetwork")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="http_proxy">
                  {t("system.httpProxy")}
                </FieldLabel>
                <Input
                  id="http_proxy"
                  placeholder={t("system.proxyPlaceholder")}
                  className="font-mono text-xs"
                  {...form.register("http_proxy")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="https_proxy">
                  {t("system.httpsProxy")}
                </FieldLabel>
                <Input
                  id="https_proxy"
                  placeholder={t("system.proxyPlaceholder")}
                  className="font-mono text-xs"
                  {...form.register("https_proxy")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="no_proxy">{t("system.noProxy")}</FieldLabel>
                <Input
                  id="no_proxy"
                  placeholder={t("system.noProxyPlaceholder")}
                  className="font-mono text-xs"
                  {...form.register("no_proxy")}
                />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {/* Timezone & Public URL */}
        <Card className="gap-0 py-0">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <Globe className="size-4 text-muted-foreground" />
              {t("system.sectionRegion")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel>{t("system.timezone")}</FieldLabel>
                <Select
                  items={TIMEZONE_ITEMS}
                  value={form.watch("timezone")}
                  onValueChange={(v) => v && form.setValue("timezone", v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {TIMEZONE_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          <span className="font-mono text-xs">{item.label}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field data-invalid={Boolean(urlErr) || undefined}>
                <FieldLabel htmlFor="public_base_url">
                  {t("system.publicBaseUrl")}
                </FieldLabel>
                <Input
                  id="public_base_url"
                  aria-invalid={Boolean(urlErr) || undefined}
                  placeholder={t("system.publicBaseUrlPlaceholder")}
                  className="font-mono text-xs"
                  {...form.register("public_base_url")}
                />
                {urlErr ? (
                  <FieldError>{urlErr.message}</FieldError>
                ) : (
                  <FieldDescription>
                    {t("system.publicBaseUrlDesc")}
                  </FieldDescription>
                )}
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {/* Policy */}
        <Card className="gap-0 py-0 lg:col-span-2">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <SlidersHorizontal className="size-4 text-muted-foreground" />
              {t("system.sectionPolicy")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 p-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="article_max_days">
                  {t("system.articleMaxDays")}
                </FieldLabel>
                <Input
                  id="article_max_days"
                  type="number"
                  className="tabular-nums"
                  {...form.register("article_max_days")}
                />
                <FieldDescription>
                  {t("system.articleMaxDaysDesc")}
                </FieldDescription>
              </Field>

              <Field data-invalid={Boolean(countsErr) || undefined}>
                <FieldLabel htmlFor="getter_failure_alert_after">
                  {t("system.getterFailureAlertAfter")}
                </FieldLabel>
                <Input
                  id="getter_failure_alert_after"
                  aria-invalid={Boolean(countsErr) || undefined}
                  className="font-mono text-xs tabular-nums"
                  {...form.register("getter_failure_alert_after")}
                />
                {countsErr ? (
                  <FieldError>{countsErr.message}</FieldError>
                ) : (
                  <FieldDescription>
                    {t("system.getterFailureAlertAfterDesc")}
                  </FieldDescription>
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="getter_fetch_retries">
                  {t("system.getterFetchRetries")}
                </FieldLabel>
                <Input
                  id="getter_fetch_retries"
                  type="number"
                  className="tabular-nums"
                  {...form.register("getter_fetch_retries")}
                />
                <FieldDescription>
                  {t("system.getterFetchRetriesDesc")}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="flow_timeout_seconds">
                  {t("system.flowTimeoutSeconds")}
                </FieldLabel>
                <Input
                  id="flow_timeout_seconds"
                  type="number"
                  className="tabular-nums"
                  {...form.register("flow_timeout_seconds")}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="warning_retry_max_hours">
                  {t("system.warningRetryMaxHours")}
                </FieldLabel>
                <Input
                  id="warning_retry_max_hours"
                  type="number"
                  className="tabular-nums"
                  {...form.register("warning_retry_max_hours")}
                />
              </Field>

              <Field
                orientation="horizontal"
                className="justify-between self-end rounded-lg border px-3 py-2"
              >
                <div className="flex flex-col gap-0.5">
                  <FieldLabel
                    htmlFor="run_on_startup"
                    className="cursor-pointer"
                  >
                    {t("system.runOnStartup")}
                  </FieldLabel>
                  <FieldDescription className="text-[11px]">
                    {t("system.runOnStartupDesc")}
                  </FieldDescription>
                </div>
                <Switch
                  id="run_on_startup"
                  checked={form.watch("run_on_startup")}
                  onCheckedChange={(v) => form.setValue("run_on_startup", v)}
                />
              </Field>
            </div>

            <Field
              orientation="horizontal"
              className={cn(
                "justify-between rounded-lg border px-4 py-3 transition-colors",
                dryRunOn
                  ? "border-warning/40 bg-warning-subtle text-warning-subtle-foreground"
                  : "bg-muted/20",
              )}
            >
              <div className="flex items-start gap-2.5">
                <FlaskConical
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    dryRunOn
                      ? "text-warning-subtle-foreground"
                      : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel
                    htmlFor="push_dry_run"
                    className="cursor-pointer font-semibold"
                  >
                    {t("system.pushDryRun")}
                  </FieldLabel>
                  <FieldDescription
                    className={
                      dryRunOn ? "text-warning-subtle-foreground/85" : undefined
                    }
                  >
                    {t("system.pushDryRunDesc")}
                  </FieldDescription>
                </div>
              </div>
              <Switch
                id="push_dry_run"
                checked={dryRunOn}
                onCheckedChange={(v) => form.setValue("push_dry_run", v)}
              />
            </Field>
          </CardContent>
        </Card>

        {/* Capabilities */}
        <Card className="gap-0 py-0">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <Cpu className="size-4 text-muted-foreground" />
              {t("system.sectionCapabilities")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <dl className="divide-y divide-border/70 text-xs">
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-muted-foreground">
                  {t("system.capHostVersion")}
                </dt>
                <dd className="font-mono font-medium tabular-nums">
                  {caps.host_version}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-muted-foreground">
                  {t("system.capProtocol")}
                </dt>
                <dd className="font-mono font-medium tabular-nums">
                  v{caps.protocol_version}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-muted-foreground">
                  {t("system.capBootId")}
                </dt>
                <dd className="font-mono font-medium">{caps.host_boot_id}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-muted-foreground">
                  {t("system.capMarkdown")}
                </dt>
                <dd className="font-mono font-medium">{caps.markdown}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-muted-foreground">
                  {t("system.capMaxUpload")}
                </dt>
                <dd className="font-mono font-medium tabular-nums">
                  {formatBytes(caps.max_upload_bytes)}
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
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
        <Card className="gap-0 py-0">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <Wrench className="size-4 text-muted-foreground" />
              {t("system.sectionMaintenance")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3 p-4">
            <CardDescription className="text-xs leading-relaxed">
              {t("system.pruneDesc")}
            </CardDescription>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPruneOpen(true)}
            >
              <Trash2 data-icon="inline-start" />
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
