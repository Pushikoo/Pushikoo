import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { FieldProps, RJSFSchema, UiSchema } from "@rjsf/utils";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatSecretPath } from "@/lib/secretPath";
import {
  getDefaultForSchema,
  humanizeKey,
  type SchemaFormContext,
} from "./schemaHelpers";

export type SecretAction = "keep" | "clear" | "overwrite";

function formatTitle(raw: string | undefined, fallbackName: string): string {
  const label = raw || fallbackName;
  if (!label) return "";
  if (/^[a-z0-9_]+$/.test(label) && label.includes("_")) {
    return humanizeKey(label);
  }
  return label;
}

/**
 * Strict `writeOnly` secret field preserving Pushikoo's three-state protocol:
 * - `undefined` (omitted) => Keep existing secret
 * - `null` => Clear existing secret
 * - `string` => Overwrite existing secret
 */
export function SecretField({
  fieldPathId,
  name,
  schema,
  formData,
  required,
  disabled,
  readonly,
  onChange,
  registry,
}: FieldProps<unknown, RJSFSchema, SchemaFormContext>) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  const path = formatSecretPath(fieldPathId.path);
  const setSecretPaths = registry?.formContext?.setSecretPaths ?? [];
  const isSet = path ? setSecretPaths.includes(path) : false;
  const label = formatTitle(schema.title, name);

  const action: SecretAction =
    formData === null
      ? "clear"
      : typeof formData === "string"
        ? "overwrite"
        : "keep";

  const handleModeChange = (vals: string[]) => {
    const next = vals[0] as SecretAction | undefined;
    if (!next) return;
    if (next === "keep") onChange(undefined, fieldPathId.path);
    else if (next === "clear") onChange(null, fieldPathId.path);
    else onChange("", fieldPathId.path);
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-md bg-background text-muted-foreground ring-1 ring-border">
            <KeyRound className="size-3.5" aria-hidden="true" />
          </span>
          <Label
            htmlFor={fieldPathId.$id}
            className="inline-flex items-center gap-1 text-[13px] font-medium"
          >
            <span>{label}</span>
            {required && (
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            )}
          </Label>
          <Badge variant={isSet ? "success" : "muted"}>
            {isSet ? t("schemaForm.secretSet") : t("schemaForm.secretNotSet")}
          </Badge>
        </div>

        {isSet && (
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label={label}
            value={[action]}
            disabled={disabled || readonly}
            onValueChange={handleModeChange}
          >
            <ToggleGroupItem value="keep">
              {t("schemaForm.secretActionKeep")}
            </ToggleGroupItem>
            <ToggleGroupItem
              value="clear"
              className="aria-pressed:bg-destructive/12 aria-pressed:text-destructive"
            >
              {t("schemaForm.secretActionClear")}
            </ToggleGroupItem>
            <ToggleGroupItem value="overwrite">
              {t("schemaForm.secretActionOverwrite")}
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>

      {schema.description && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {schema.description}
        </p>
      )}

      {isSet && action === "keep" && (
        <p className="text-xs text-muted-foreground">
          {t("schemaForm.secretKeepHint")}
        </p>
      )}

      {isSet && action === "clear" && (
        <p className="text-xs font-medium text-destructive">
          {t("schemaForm.secretClearHint")}
        </p>
      )}

      {(!isSet || action === "overwrite") && (
        <InputGroup className="h-9 bg-background">
          <InputGroupInput
            id={fieldPathId.$id}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            disabled={disabled || readonly}
            readOnly={readonly}
            value={typeof formData === "string" ? formData : ""}
            placeholder={
              isSet
                ? t("schemaForm.secretOverwritePlaceholder")
                : t("schemaForm.secretNewPlaceholder")
            }
            onChange={(e) => onChange(e.target.value, fieldPathId.path)}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="button"
              size="icon-xs"
              aria-label={visible ? "Hide" : "Show"}
              onClick={() => setVisible((v) => !v)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      )}
    </div>
  );
}

/**
 * Clean toggleable field for Pydantic-style `Optional[T]` schemas
 * (`anyOf: [T, { type: "null" }]` or `type: [T, "null"]`).
 * Replaces ugly raw `"array | null"` type-switcher pills with a crisp Switch.
 */
export function NullableField(
  props: FieldProps<unknown, RJSFSchema, SchemaFormContext>,
) {
  const { t } = useTranslation();
  const {
    fieldPathId,
    name,
    schema,
    uiSchema,
    formData,
    required,
    disabled,
    readonly,
    onChange,
    onBlur,
    onFocus,
    errorSchema,
    registry,
    formContext,
  } = props;

  const opts = (uiSchema?.["ui:options"] ?? {}) as {
    innerUiSchema?: UiSchema;
    nullableSchema?: RJSFSchema;
  };
  const innerSchema = opts.nullableSchema;
  if (!innerSchema) {
    return null;
  }

  const label = formatTitle(schema.title ?? innerSchema.title, name);
  const description = schema.description ?? innerSchema.description;
  const isNull = formData === null || formData === undefined;
  const rootSchema = registry.formContext?.rootSchema ?? registry.rootSchema;
  const SchemaField = registry.fields.SchemaField;

  const handleToggle = (enabled: boolean) => {
    if (enabled) {
      onChange(getDefaultForSchema(innerSchema, rootSchema), fieldPathId.path);
    } else {
      onChange(null, fieldPathId.path);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-2.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Label
              htmlFor={`${fieldPathId.$id}-nullable-toggle`}
              className="cursor-pointer text-[13px] font-medium text-foreground"
            >
              <span>{label}</span>
              {required && (
                <span className="ml-1 text-destructive" aria-hidden="true">
                  *
                </span>
              )}
            </Label>
            {isNull && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                null
              </span>
            )}
          </div>
          {description && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          <span className="text-[11px] text-muted-foreground">
            {isNull ? t("schemaForm.nullableUnset") : t("schemaForm.nullableEnabled")}
          </span>
          <Switch
            id={`${fieldPathId.$id}-nullable-toggle`}
            checked={!isNull}
            disabled={disabled || readonly}
            onCheckedChange={handleToggle}
          />
        </div>
      </div>

      {!isNull && (
        <SchemaField
          name={name}
          schema={{
            ...innerSchema,
            // Title & description already rendered cleanly in the toggle header
            title: "",
            description: "",
          }}
          uiSchema={{
            ...(opts.innerUiSchema ?? {}),
            "ui:options": {
              ...((opts.innerUiSchema?.["ui:options"] as Record<string, unknown>) ?? {}),
              label: false,
            },
          }}
          fieldPathId={fieldPathId}
          formData={formData}
          errorSchema={errorSchema}
          disabled={disabled}
          readonly={readonly}
          required={required}
          onChange={onChange}
          onBlur={onBlur}
          onFocus={onFocus}
          registry={registry}
          formContext={formContext}
        />
      )}
    </div>
  );
}

export const schemaFormFields = {
  secretField: SecretField,
  nullableField: NullableField,
};
