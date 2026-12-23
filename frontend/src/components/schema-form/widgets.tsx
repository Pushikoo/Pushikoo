import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { WidgetProps } from "@rjsf/utils";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export function TextWidget({
  id,
  value,
  required,
  disabled,
  readonly,
  autofocus,
  placeholder,
  rawErrors,
  onChange,
  onBlur,
  onFocus,
  options,
  schema,
}: WidgetProps) {
  const inputType =
    typeof options.inputType === "string"
      ? options.inputType
      : schema.format === "uri" || schema.format === "url"
        ? "url"
        : schema.format === "email"
          ? "email"
          : "text";

  return (
    <Input
      id={id}
      type={inputType}
      value={value ?? ""}
      required={required}
      disabled={disabled || readonly}
      readOnly={readonly}
      autoFocus={autofocus}
      placeholder={placeholder}
      aria-invalid={Boolean(rawErrors?.length) || undefined}
      onChange={(e) => {
        const next = e.target.value;
        onChange(next === "" ? options.emptyValue : next);
      }}
      onBlur={(e) => onBlur(id, e.target.value)}
      onFocus={(e) => onFocus(id, e.target.value)}
      className="h-9 bg-background"
    />
  );
}

export function PasswordWidget({
  id,
  value,
  required,
  disabled,
  readonly,
  autofocus,
  placeholder,
  rawErrors,
  onChange,
  onBlur,
  onFocus,
  options,
}: WidgetProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  return (
    <InputGroup className="h-9 bg-background">
      <InputGroupInput
        id={id}
        type={visible ? "text" : "password"}
        autoComplete="new-password"
        value={value ?? ""}
        required={required}
        disabled={disabled || readonly}
        readOnly={readonly}
        autoFocus={autofocus}
        placeholder={placeholder}
        aria-invalid={Boolean(rawErrors?.length) || undefined}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next === "" ? options.emptyValue : next);
        }}
        onBlur={(e) => onBlur(id, e.target.value)}
        onFocus={(e) => onFocus(id, e.target.value)}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-xs"
          aria-label={visible ? t("app.passwordHide") : t("app.passwordShow")}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

export function TextareaWidget({
  id,
  value,
  required,
  disabled,
  readonly,
  autofocus,
  placeholder,
  rawErrors,
  onChange,
  onBlur,
  onFocus,
  options,
}: WidgetProps) {
  const rows = typeof options.rows === "number" ? options.rows : 3;
  return (
    <Textarea
      id={id}
      rows={rows}
      value={value ?? ""}
      required={required}
      disabled={disabled || readonly}
      readOnly={readonly}
      autoFocus={autofocus}
      placeholder={placeholder}
      aria-invalid={Boolean(rawErrors?.length) || undefined}
      onChange={(e) => {
        const next = e.target.value;
        onChange(next === "" ? options.emptyValue : next);
      }}
      onBlur={(e) => onBlur(id, e.target.value)}
      onFocus={(e) => onFocus(id, e.target.value)}
      className="bg-background"
    />
  );
}

export function UpDownWidget({
  id,
  value,
  required,
  disabled,
  readonly,
  autofocus,
  placeholder,
  rawErrors,
  schema,
  onChange,
  onBlur,
  onFocus,
}: WidgetProps) {
  const isInt = schema.type === "integer";
  return (
    <Input
      id={id}
      type="number"
      min={typeof schema.minimum === "number" ? schema.minimum : undefined}
      max={typeof schema.maximum === "number" ? schema.maximum : undefined}
      step={
        typeof schema.multipleOf === "number"
          ? schema.multipleOf
          : isInt
            ? 1
            : "any"
      }
      value={value === undefined || value === null ? "" : String(value)}
      required={required}
      disabled={disabled || readonly}
      readOnly={readonly}
      autoFocus={autofocus}
      placeholder={placeholder}
      aria-invalid={Boolean(rawErrors?.length) || undefined}
      className="h-9 bg-background tabular-nums"
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") {
          onChange(undefined);
        } else {
          const num = isInt ? parseInt(raw, 10) : Number(raw);
          onChange(Number.isNaN(num) ? undefined : num);
        }
      }}
      onBlur={(e) => onBlur(id, e.target.value)}
      onFocus={(e) => onFocus(id, e.target.value)}
    />
  );
}

export function CheckboxWidget({
  id,
  value,
  disabled,
  readonly,
  label,
  schema,
  onChange,
}: WidgetProps) {
  const checked = Boolean(value);
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex items-center justify-between gap-4 rounded-lg border border-border/80 bg-card px-3.5 py-2.5 transition-colors hover:bg-muted/35",
        (disabled || readonly) && "cursor-not-allowed opacity-60",
        !(disabled || readonly) && "cursor-pointer",
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">
          {label}
        </span>
        {schema.description && (
          <span className="text-xs leading-relaxed text-muted-foreground">
            {schema.description}
          </span>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled || readonly}
        onCheckedChange={(next) => onChange(next)}
      />
    </label>
  );
}

export function SelectWidget({
  id,
  value,
  disabled,
  readonly,
  placeholder,
  options,
  rawErrors,
  onChange,
  onBlur,
}: WidgetProps) {
  const { t } = useTranslation();
  const enumOptions = (options.enumOptions ?? []) as Array<{
    label: string;
    value: unknown;
  }>;

  const items = enumOptions.map((opt, idx) => ({
    value: String(idx),
    label: opt.label,
    raw: opt.value,
  }));

  const currentIdx = enumOptions.findIndex((opt) =>
    Object.is(opt.value, value),
  );
  const selectedStr = currentIdx >= 0 ? String(currentIdx) : null;

  return (
    <Select
      items={items.map((it) => ({ value: it.value, label: it.label }))}
      value={selectedStr}
      disabled={disabled || readonly}
      onValueChange={(nextStr) => {
        if (nextStr === null) return;
        const found = items.find((it) => it.value === nextStr);
        if (found) {
          onChange(found.raw);
          onBlur(id, found.raw);
        }
      }}
    >
      <SelectTrigger
        id={id}
        aria-invalid={Boolean(rawErrors?.length) || undefined}
        className="h-9 w-full bg-background"
      >
        <SelectValue placeholder={placeholder ?? t("schemaForm.pickOption")} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export const schemaFormWidgets = {
  TextWidget,
  PasswordWidget,
  TextareaWidget,
  UpDownWidget,
  CheckboxWidget,
  SelectWidget,
};
