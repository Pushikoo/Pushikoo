import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarClock, CheckCircle2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatDateTime, getIntlLocale } from "@/lib/utils";
import {
  describeCron,
  getNextCronRuns,
  parseCronExpression,
} from "./cronUtils";

export interface CronEditorProps {
  value: string;
  onChange: (next: string) => void;
  timezone: string;
}

const PRESETS = [
  { key: "presetEvery5m", expr: "*/5 * * * *" },
  { key: "presetHourly", expr: "0 * * * *" },
  { key: "presetDaily9", expr: "0 9 * * *" },
  { key: "preset6Field", expr: "59 */5 7-22 * * *" },
  { key: "preset7Field", expr: "0 0 8 * * * 2027" },
] as const;

export function CronEditor({ value, onChange, timezone }: CronEditorProps) {
  const { t, i18n } = useTranslation();

  const parsed = useMemo(() => parseCronExpression(value), [value]);
  const readable = useMemo(
    () => (parsed.valid ? describeCron(value, i18n.language) : ""),
    [parsed.valid, value, i18n.language],
  );
  const nextRuns = useMemo(
    () => (parsed.valid ? getNextCronRuns(value, 5, timezone) : []),
    [parsed.valid, value, timezone],
  );

  const errorMessage = useMemo(() => {
    if (parsed.valid || !parsed.error) return null;
    if (parsed.error.code === "empty") return t("crons.invalidExpression");
    if (parsed.error.code === "field_count") {
      return t("crons.fieldCountInvalid", { count: parsed.error.count });
    }
    return t("crons.fieldInvalid", {
      index: parsed.error.index,
      field: t(`crons.fields.${parsed.error.field}`),
      value: parsed.error.value,
    });
  }, [parsed, t]);

  const invalid = !parsed.valid && value.trim().length > 0;

  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={invalid || undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldLabel htmlFor="cron-expr-input">
            {t("crons.expressionLabel")}
          </FieldLabel>
          <span className="font-mono text-xs text-muted-foreground">
            {timezone}
          </span>
        </div>
        <Input
          id="cron-expr-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("crons.expressionPlaceholder")}
          className="font-mono"
          aria-invalid={invalid || undefined}
        />
        <FieldDescription className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          <span>{t("crons.formatBadge5")}</span>
          <span>{t("crons.formatBadge6")}</span>
          <span>{t("crons.formatBadge7")}</span>
        </FieldDescription>
      </Field>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("crons.presets")}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <Button
              key={preset.expr}
              type="button"
              size="sm"
              variant={value.trim() === preset.expr ? "default" : "outline"}
              onClick={() => onChange(preset.expr)}
            >
              {t(`crons.${preset.key}`)}
            </Button>
          ))}
        </div>
      </div>

      {value.trim().length > 0 &&
        (parsed.valid ? (
          <div className="flex flex-col gap-3 rounded-lg border border-success/30 bg-success/8 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground">
                    {t("crons.humanReadable")}
                  </span>
                  <span className="text-sm font-medium">
                    {readable || value}
                  </span>
                </div>
              </div>
              <Badge variant="success">{parsed.fieldCount}</Badge>
            </div>

            <div className="flex flex-col gap-1.5 border-t border-success/20 pt-2.5">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CalendarClock className="size-3.5" />
                <span>{t("crons.nextRuns", { count: 5, tz: timezone })}</span>
              </div>
              {nextRuns.length > 0 ? (
                <ul className="grid gap-1 font-mono text-xs tabular-nums sm:grid-cols-2">
                  {nextRuns.map((dt, idx) => (
                    <li
                      key={dt.toISOString()}
                      className="flex items-center gap-2 rounded-md border bg-background/80 px-2 py-1"
                    >
                      <span className="text-muted-foreground">{idx + 1}.</span>
                      <span>
                        {formatDateTime(
                          dt.toISOString(),
                          getIntlLocale(i18n.language),
                          timezone,
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t("crons.noNextRuns")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ))}
    </div>
  );
}
