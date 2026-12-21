import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, CheckCircle2, AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/utils";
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

  const formatHint =
    parsed.fieldCount === 5
      ? t("crons.formatBadge5")
      : parsed.fieldCount === 6
        ? t("crons.formatBadge6")
        : parsed.fieldCount === 7
          ? t("crons.formatBadge7")
          : null;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="cron-expr-input">{t("crons.expressionLabel")}</Label>
          <Badge variant="muted" className="text-[11px]">
            {t("crons.timezoneBadge", { tz: timezone })}
          </Badge>
        </div>
        <Input
          id="cron-expr-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("crons.expressionPlaceholder")}
          className="font-mono text-sm"
          aria-invalid={!parsed.valid && value.trim().length > 0}
        />
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <Badge variant="outline" className="font-normal">
            {t("crons.formatBadge5")}
          </Badge>
          <Badge variant="outline" className="font-normal">
            {t("crons.formatBadge6")}
          </Badge>
          <Badge variant="outline" className="font-normal">
            {t("crons.formatBadge7")}
          </Badge>
        </div>
      </div>

      {/* Presets */}
      <div className="space-y-1.5">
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
              className="h-7 text-xs px-2.5"
              onClick={() => onChange(preset.expr)}
            >
              {t(`crons.${preset.key}`)}
            </Button>
          ))}
        </div>
      </div>

      {/* Preview box */}
      {value.trim().length > 0 &&
        (parsed.valid ? (
          <div className="rounded-lg border border-success/30 bg-success/6 p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {t("crons.humanReadable")}
                  </div>
                  <div className="text-sm font-medium text-foreground">
                    {readable || value}
                  </div>
                </div>
              </div>
              {formatHint && (
                <Badge variant="success" className="text-[10px] shrink-0">
                  {parsed.fieldCount}
                </Badge>
              )}
            </div>

            <div className="border-t border-success/20 pt-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5" />
                {t("crons.nextRuns", { count: 5, tz: timezone })}
              </div>
              {nextRuns.length > 0 ? (
                <ul className="grid gap-1 sm:grid-cols-2 text-xs font-mono text-foreground">
                  {nextRuns.map((dt, idx) => (
                    <li
                      key={dt.toISOString()}
                      className="flex items-center gap-2 rounded bg-background/70 px-2 py-1 border"
                    >
                      <span className="text-muted-foreground">{idx + 1}.</span>
                      <span>
                        {formatDateTime(
                          dt.toISOString(),
                          i18n.language === "en" ? "en-US" : "zh-CN",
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
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-xs text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        ))}
    </div>
  );
}
