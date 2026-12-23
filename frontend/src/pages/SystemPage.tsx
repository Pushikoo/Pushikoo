import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Check,
  ChevronsUpDown,
  Cpu,
  FlaskConical,
  Globe,
  Network,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import { isNotImplementedError } from "@/api/errors";
import {
  useSaveSystemSettingsMutation,
  useSystemSettingsQuery,
} from "@/api/hooks";
import {
  ErrorState,
  PageHeader,
  PageSkeleton,
} from "@/components/common/StateViews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { toastError } from "@/lib/toastError";
import { cn, formatBytes } from "@/lib/utils";

const FALLBACK_TIMEZONES = [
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

function getSupportedTimezones(): string[] {
  try {
    const intl = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    if (typeof intl.supportedValuesOf === "function") {
      const list = intl.supportedValuesOf("timeZone");
      if (Array.isArray(list) && list.length > 0) {
        return list.includes("UTC") ? list : ["UTC", ...list];
      }
    }
  } catch {
    // fallback below
  }
  return FALLBACK_TIMEZONES;
}

export function SystemPage() {
  const { t } = useTranslation();
  const sysQuery = useSystemSettingsQuery();
  const saveSys = useSaveSystemSettingsMutation();
  const [tzOpen, setTzOpen] = useState(false);

  const timezones = useMemo(() => getSupportedTimezones(), []);

  const intRangeMsg = (min: number, max: number) =>
    t("system.validationIntRange", { min, max });

  const schema = z.object({
    http_proxy: z.string(),
    https_proxy: z.string(),
    no_proxy: z.string(),
    article_max_days: z.coerce
      .number({ invalid_type_error: intRangeMsg(1, 3650) })
      .int(intRangeMsg(1, 3650))
      .min(1, intRangeMsg(1, 3650))
      .max(3650, intRangeMsg(1, 3650)),
    getter_fetch_retries: z.coerce
      .number({ invalid_type_error: intRangeMsg(0, 20) })
      .int(intRangeMsg(0, 20))
      .min(0, intRangeMsg(0, 20))
      .max(20, intRangeMsg(0, 20)),
    flow_timeout_seconds: z.coerce
      .number({ invalid_type_error: intRangeMsg(30, 7200) })
      .int(intRangeMsg(30, 7200))
      .min(30, intRangeMsg(30, 7200))
      .max(7200, intRangeMsg(30, 7200)),
    warning_retry_max_hours: z.coerce
      .number({ invalid_type_error: intRangeMsg(1, 168) })
      .int(intRangeMsg(1, 168))
      .min(1, intRangeMsg(1, 168))
      .max(168, intRangeMsg(1, 168)),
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
      getter_fetch_retries: 3,
      flow_timeout_seconds: 600,
      warning_retry_max_hours: 24,
      run_on_startup: false,
      push_dry_run: false,
      timezone: "Asia/Shanghai",
      public_base_url: "",
    },
  });

  const resetToServer = () => {
    const s = sysQuery.data;
    if (!s) return;
    form.reset({
      http_proxy: s.proxy.http_proxy,
      https_proxy: s.proxy.https_proxy,
      no_proxy: s.proxy.no_proxy,
      article_max_days: s.policy.article_max_days,
      getter_fetch_retries: s.policy.getter_fetch_retries,
      flow_timeout_seconds: s.policy.flow_timeout_seconds,
      warning_retry_max_hours: s.policy.warning_retry_max_hours,
      run_on_startup: s.policy.run_on_startup,
      push_dry_run: s.push_dry_run,
      timezone: s.timezone,
      public_base_url: s.public_base_url,
    });
  };

  useEffect(() => {
    if (sysQuery.data) {
      resetToServer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sysQuery.data]);

  const { isDirty, errors } = form.formState;

  // Warn on tab close / reload when there are unsaved changes (G-3)
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const handleInvalid = (invalidErrors: FieldErrors<FormValues>) => {
    const keys = Object.keys(invalidErrors) as (keyof FormValues)[];
    const count = keys.length;
    if (count > 0) {
      toast.add({
        title: t("common.fixValidationErrors", { count }),
        type: "error",
      });
      const firstKey = keys[0]!;
      const el = document.getElementById(firstKey);
      if (el) {
        el.scrollIntoView?.({ behavior: "smooth", block: "center" });
        el.focus?.();
      }
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await saveSys.mutateAsync({
        proxy: {
          http_proxy: values.http_proxy.trim(),
          https_proxy: values.https_proxy.trim(),
          no_proxy: values.no_proxy.trim(),
        },
        policy: {
          article_max_days: values.article_max_days,
          getter_fetch_retries: values.getter_fetch_retries,
          flow_timeout_seconds: values.flow_timeout_seconds,
          warning_retry_max_hours: values.warning_retry_max_hours,
          run_on_startup: values.run_on_startup,
        },
        timezone: values.timezone,
        public_base_url: values.public_base_url.trim(),
        push_dry_run: values.push_dry_run,
      });
      form.reset(values);
      toast.add({ title: t("system.saved"), type: "success" });
    } catch (err) {
      if (isNotImplementedError(err)) {
        toast.add({ title: t("common.notImplementedTitle"), type: "error" });
      } else {
        toastError(err, "common.saveFailed", t);
      }
    }
  }, handleInvalid);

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
  const savedDryRun = sysQuery.data.push_dry_run;
  const dryRunOn = form.watch("push_dry_run");
  const dryRunUnsaved = dryRunOn !== savedDryRun;
  const selectedTimezone = form.watch("timezone");

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      noValidate
      className={cn("flex flex-col gap-5", isDirty && "pb-20")}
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
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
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
                  className="text-sm"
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
                  className="text-sm"
                  {...form.register("https_proxy")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="no_proxy">{t("system.noProxy")}</FieldLabel>
                <Input
                  id="no_proxy"
                  placeholder={t("system.noProxyPlaceholder")}
                  className="text-sm"
                  {...form.register("no_proxy")}
                />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {/* Timezone & Public URL */}
        <Card className="gap-0 py-0">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Globe className="size-4 text-muted-foreground" />
              {t("system.sectionRegion")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="timezone">
                  {t("system.timezone")}
                </FieldLabel>
                <Popover open={tzOpen} onOpenChange={setTzOpen}>
                  <PopoverTrigger
                    render={
                      <Button
                        id="timezone"
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={tzOpen}
                        className="w-full justify-between font-normal"
                      />
                    }
                  >
                    <span className="truncate">{selectedTimezone}</span>
                    <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
                  </PopoverTrigger>
                  <PopoverContent className="w-72 p-0" align="start">
                    <Command>
                      <CommandInput
                        placeholder={t("system.timezoneSearchPlaceholder")}
                      />
                      <CommandList>
                        <CommandEmpty>{t("common.noResults")}</CommandEmpty>
                        <CommandGroup>
                          {timezones.map((tz) => (
                            <CommandItem
                              key={tz}
                              value={tz}
                              onSelect={() => {
                                form.setValue("timezone", tz, {
                                  shouldDirty: true,
                                  shouldValidate: true,
                                });
                                setTzOpen(false);
                              }}
                            >
                              <Check
                                className={cn(
                                  "size-4",
                                  selectedTimezone === tz
                                    ? "opacity-100 text-primary"
                                    : "opacity-0",
                                )}
                              />
                              <span className="truncate text-xs">{tz}</span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </Field>
              <Field data-invalid={Boolean(errors.public_base_url) || undefined}>
                <FieldLabel htmlFor="public_base_url">
                  {t("system.publicBaseUrl")}
                </FieldLabel>
                <Input
                  id="public_base_url"
                  aria-invalid={Boolean(errors.public_base_url) || undefined}
                  placeholder={t("system.publicBaseUrlPlaceholder")}
                  className="text-sm"
                  {...form.register("public_base_url")}
                />
                {errors.public_base_url ? (
                  <FieldError>{errors.public_base_url.message}</FieldError>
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
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <SlidersHorizontal className="size-4 text-muted-foreground" />
              {t("system.sectionPolicy")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 p-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field data-invalid={Boolean(errors.article_max_days) || undefined}>
                <FieldLabel htmlFor="article_max_days">
                  {t("system.articleMaxDays")}
                </FieldLabel>
                <InputGroup className="bg-background">
                  <InputGroupInput
                    id="article_max_days"
                    type="number"
                    aria-invalid={Boolean(errors.article_max_days) || undefined}
                    className="tabular-nums"
                    {...form.register("article_max_days")}
                  />
                  <InputGroupAddon align="inline-end">
                    <span className="text-xs text-muted-foreground">
                      {t("system.daysUnit")}
                    </span>
                  </InputGroupAddon>
                </InputGroup>
                {errors.article_max_days ? (
                  <FieldError>{errors.article_max_days.message}</FieldError>
                ) : (
                  <FieldDescription>
                    {t("system.articleMaxDaysDesc")}
                  </FieldDescription>
                )}
              </Field>

              <Field
                data-invalid={Boolean(errors.getter_fetch_retries) || undefined}
              >
                <FieldLabel htmlFor="getter_fetch_retries">
                  {t("system.getterFetchRetries")}
                </FieldLabel>
                <InputGroup className="bg-background">
                  <InputGroupInput
                    id="getter_fetch_retries"
                    type="number"
                    aria-invalid={
                      Boolean(errors.getter_fetch_retries) || undefined
                    }
                    className="tabular-nums"
                    {...form.register("getter_fetch_retries")}
                  />
                  <InputGroupAddon align="inline-end">
                    <span className="text-xs text-muted-foreground">
                      {t("system.timesUnit")}
                    </span>
                  </InputGroupAddon>
                </InputGroup>
                {errors.getter_fetch_retries ? (
                  <FieldError>{errors.getter_fetch_retries.message}</FieldError>
                ) : (
                  <FieldDescription>
                    {t("system.getterFetchRetriesDesc")}
                  </FieldDescription>
                )}
              </Field>

              <Field
                data-invalid={Boolean(errors.flow_timeout_seconds) || undefined}
              >
                <FieldLabel htmlFor="flow_timeout_seconds">
                  {t("system.flowTimeoutSeconds")}
                </FieldLabel>
                <InputGroup className="bg-background">
                  <InputGroupInput
                    id="flow_timeout_seconds"
                    type="number"
                    aria-invalid={
                      Boolean(errors.flow_timeout_seconds) || undefined
                    }
                    className="tabular-nums"
                    {...form.register("flow_timeout_seconds")}
                  />
                  <InputGroupAddon align="inline-end">
                    <span className="text-xs text-muted-foreground">
                      {t("system.secondsUnit")}
                    </span>
                  </InputGroupAddon>
                </InputGroup>
                {errors.flow_timeout_seconds && (
                  <FieldError>{errors.flow_timeout_seconds.message}</FieldError>
                )}
              </Field>

              <Field
                data-invalid={
                  Boolean(errors.warning_retry_max_hours) || undefined
                }
              >
                <FieldLabel htmlFor="warning_retry_max_hours">
                  {t("system.warningRetryMaxHours")}
                </FieldLabel>
                <InputGroup className="bg-background">
                  <InputGroupInput
                    id="warning_retry_max_hours"
                    type="number"
                    aria-invalid={
                      Boolean(errors.warning_retry_max_hours) || undefined
                    }
                    className="tabular-nums"
                    {...form.register("warning_retry_max_hours")}
                  />
                  <InputGroupAddon align="inline-end">
                    <span className="text-xs text-muted-foreground">
                      {t("system.hoursUnit")}
                    </span>
                  </InputGroupAddon>
                </InputGroup>
                {errors.warning_retry_max_hours ? (
                  <FieldError>
                    {errors.warning_retry_max_hours.message}
                  </FieldError>
                ) : (
                  <FieldDescription>
                    {t("system.warningRetryMaxHoursDesc")}
                  </FieldDescription>
                )}
              </Field>

              <Field
                orientation="horizontal"
                className="justify-between self-start rounded-lg border px-3 py-2.5 lg:col-span-2"
              >
                <div className="flex flex-col gap-0.5">
                  <FieldLabel
                    htmlFor="run_on_startup"
                    className="cursor-pointer"
                  >
                    {t("system.runOnStartup")}
                  </FieldLabel>
                  <FieldDescription className="text-xs">
                    {t("system.runOnStartupDesc")}
                  </FieldDescription>
                </div>
                <Switch
                  id="run_on_startup"
                  checked={form.watch("run_on_startup")}
                  onCheckedChange={(v) =>
                    form.setValue("run_on_startup", v, { shouldDirty: true })
                  }
                />
              </Field>
            </div>

            {/* SYS-3: Highlight reflects saved state; unsaved toggle gets an explicit "未保存" badge */}
            <Field
              orientation="horizontal"
              className={cn(
                "justify-between rounded-lg border px-4 py-3 transition-colors",
                savedDryRun
                  ? "border-warning/40 bg-warning-subtle text-warning-subtle-foreground"
                  : "bg-muted/20",
              )}
            >
              <div className="flex items-start gap-2.5">
                <FlaskConical
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    savedDryRun
                      ? "text-warning-subtle-foreground"
                      : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                <div className="flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FieldLabel
                      htmlFor="push_dry_run"
                      className="cursor-pointer font-semibold"
                    >
                      {t("system.pushDryRun")}
                    </FieldLabel>
                    {dryRunUnsaved && (
                      <Badge variant="outline">
                        {t("system.unsavedBadge")}
                      </Badge>
                    )}
                  </div>
                  <FieldDescription
                    className={
                      savedDryRun
                        ? "text-warning-subtle-foreground/90"
                        : undefined
                    }
                  >
                    {t("system.pushDryRunDesc")}
                  </FieldDescription>
                </div>
              </div>
              <Switch
                id="push_dry_run"
                checked={dryRunOn}
                onCheckedChange={(v) =>
                  form.setValue("push_dry_run", v, { shouldDirty: true })
                }
              />
            </Field>
          </CardContent>
        </Card>

        {/* SYS-5 / D-1: Fixed-width label column, explicit Backend version, badges separated */}
        <Card className="gap-0 py-0 lg:col-span-2">
          <CardHeader className="border-b border-border/80 bg-muted/20 py-3.5">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="size-4 text-muted-foreground" />
              {t("system.sectionCapabilities")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <dl className="divide-y divide-border/70 text-xs">
              <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
                <dt className="text-muted-foreground">
                  {t("system.capBackendVersion")}
                </dt>
                <dd className="font-medium tabular-nums">
                  {caps.host_version}
                </dd>
              </div>
              <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
                <dt className="text-muted-foreground">
                  {t("system.capProtocol")}
                </dt>
                <dd className="font-medium tabular-nums">
                  v{caps.protocol_version}
                </dd>
              </div>
              <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
                <dt className="text-muted-foreground">
                  {t("system.capBootId")}
                </dt>
                <dd className="font-mono font-medium">{caps.host_boot_id}</dd>
              </div>
              <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
                <dt className="text-muted-foreground">
                  {t("system.capMarkdown")}
                </dt>
                <dd className="font-medium">{caps.markdown}</dd>
              </div>
              <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
                <dt className="text-muted-foreground">
                  {t("system.capMaxUpload")}
                </dt>
                <dd className="font-medium tabular-nums">
                  {formatBytes(caps.max_upload_bytes)}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-4 py-3">
              <Badge variant={caps.ui_proxy_enabled ? "success" : "muted"}>
                {t("system.capUiProxy")}
              </Badge>
              <Badge variant={caps.public_url_enabled ? "success" : "muted"}>
                {t("system.capPublicUrl")}
              </Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* SYS-2: Sticky unsaved changes bar */}
      {isDirty && (
        <div className="shadow-popover-panel fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-2xl items-center justify-between gap-3 rounded-lg border border-border bg-popover px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {t("common.unsavedChanges")}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saveSys.isPending}
              onClick={resetToServer}
            >
              {t("system.discardChanges")}
            </Button>
            <Button type="submit" size="sm" disabled={saveSys.isPending}>
              {saveSys.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {t("system.saveSettings")}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
