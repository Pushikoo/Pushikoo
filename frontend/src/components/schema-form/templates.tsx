import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ADDITIONAL_PROPERTY_FLAG, getTemplate, getUiOptions } from "@rjsf/utils";
import type {
  ArrayFieldItemButtonsTemplateProps,
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  BaseInputTemplateProps,
  DescriptionFieldProps,
  FieldErrorProps,
  FieldTemplateProps,
  IconButtonProps,
  MultiSchemaFieldTemplateProps,
  ObjectFieldTemplateProps,
  TitleFieldProps,
  WrapIfAdditionalTemplateProps,
} from "@rjsf/utils";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Plus,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn, isPlainObject } from "@/lib/utils";
import { humanizeKey } from "./schemaHelpers";

function formatFieldLabel(label: string): string {
  if (!label) return "";
  // Humanize raw snake_case keys when no explicit title was provided
  if (/^[a-z0-9_]+$/.test(label) && label.includes("_")) {
    return humanizeKey(label);
  }
  return label;
}

export function BaseInputTemplate({
  id,
  name,
  value,
  type,
  placeholder,
  required,
  disabled,
  readonly,
  autofocus,
  rawErrors,
  schema,
  options,
  onChange,
  onChangeOverride,
  onBlur,
  onFocus,
}: BaseInputTemplateProps) {
  const isNumber =
    schema.type === "integer" ||
    schema.type === "number" ||
    type === "number" ||
    options.inputType === "number";
  const inputType = isNumber
    ? "number"
    : typeof options.inputType === "string"
      ? options.inputType
      : type || "text";

  return (
    <Input
      id={id}
      name={name}
      type={inputType}
      min={typeof schema.minimum === "number" ? schema.minimum : undefined}
      max={typeof schema.maximum === "number" ? schema.maximum : undefined}
      step={
        isNumber
          ? typeof schema.multipleOf === "number"
            ? schema.multipleOf
            : schema.type === "integer"
              ? 1
              : "any"
          : undefined
      }
      value={value === undefined || value === null ? "" : String(value)}
      placeholder={placeholder}
      required={required}
      disabled={disabled || readonly}
      readOnly={readonly}
      autoFocus={autofocus}
      aria-invalid={Boolean(rawErrors?.length) || undefined}
      className={cn("h-9 bg-background", isNumber && "font-mono tabular-nums")}
      onChange={
        onChangeOverride ??
        ((e) => {
          const raw = e.target.value;
          if (raw === "") {
            onChange(options.emptyValue);
          } else if (isNumber) {
            const num = schema.type === "integer" ? parseInt(raw, 10) : Number(raw);
            onChange(Number.isNaN(num) ? undefined : num);
          } else {
            onChange(raw);
          }
        })
      }
      onBlur={(e) => onBlur(id, e.target.value)}
      onFocus={(e) => onFocus(id, e.target.value)}
    />
  );
}

export function FieldTemplate(props: FieldTemplateProps) {
  const {
    id,
    classNames,
    style,
    label,
    required,
    displayLabel,
    description,
    rawDescription,
    errors,
    help,
    hidden,
    schema,
    uiSchema,
    registry,
    fieldPathId,
    children,
  } = props;

  if (hidden) {
    return <div className="hidden">{children}</div>;
  }

  const uiOptions = getUiOptions(uiSchema);
  const WrapIfAdditional = getTemplate(
    "WrapIfAdditionalTemplate",
    registry,
    uiOptions,
  );

  const isCustomField =
    uiSchema?.["ui:field"] === "secretField" ||
    uiSchema?.["ui:field"] === "nullableField";
  // Hide redundant auto-generated labels like "Remove Prefix-1" on primitive array items
  const isArrayItem =
    fieldPathId.path.length > 0 &&
    typeof fieldPathId.path[fieldPathId.path.length - 1] === "number";
  const isContainer = schema.type === "object" || schema.type === "array";
  const isBoolean = schema.type === "boolean";
  const isAdditional = ADDITIONAL_PROPERTY_FLAG in schema;
  const showLabel =
    displayLabel &&
    !isBoolean &&
    !isContainer &&
    !isCustomField &&
    !isAdditional &&
    !(isArrayItem && !schema.title) &&
    Boolean(label);
  const showDesc =
    !isBoolean && !isContainer && !isCustomField && Boolean(rawDescription);

  const content = isCustomField ? (
    <div
      className={cn("flex flex-col gap-1.5", classNames)}
      style={style as React.CSSProperties}
    >
      {children}
      {errors}
      {help}
    </div>
  ) : (
    <div
      className={cn("flex flex-col gap-1.5", classNames)}
      style={style as React.CSSProperties}
    >
      {showLabel && (
        <div className="flex flex-col gap-0.5">
          <Label
            htmlFor={id}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-foreground"
          >
            <span>{formatFieldLabel(label)}</span>
            {required && (
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            )}
          </Label>
          {showDesc && description}
        </div>
      )}
      {children}
      {errors}
      {help}
    </div>
  );

  return <WrapIfAdditional {...props}>{content}</WrapIfAdditional>;
}

export function DescriptionFieldTemplate({
  id,
  description,
}: DescriptionFieldProps) {
  if (!description) return null;
  return (
    <p id={id} className="text-xs leading-relaxed text-muted-foreground">
      {description}
    </p>
  );
}

export function TitleFieldTemplate({
  id,
  title,
  required,
}: TitleFieldProps) {
  if (!title) return null;
  return (
    <span
      id={id}
      className="inline-flex items-center gap-1 text-[13px] font-semibold text-foreground"
    >
      <span>{formatFieldLabel(title)}</span>
      {required && (
        <span className="text-destructive" aria-hidden="true">
          *
        </span>
      )}
    </span>
  );
}

export function FieldErrorTemplate({ fieldPathId, errors }: FieldErrorProps) {
  if (!errors || errors.length === 0) return null;
  return (
    <ul id={`${fieldPathId.$id}-error`} className="flex flex-col gap-1 pt-0.5">
      {errors.map((error, i) => (
        <li
          key={i}
          className="flex items-start gap-1.5 text-xs font-medium text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </li>
      ))}
    </ul>
  );
}

export function ErrorListTemplate() {
  // Errors are rendered cleanly inline under each field
  return null;
}

export function ObjectFieldTemplate({
  title,
  description,
  properties,
  required,
  disabled,
  readonly,
  // Destructure fieldPathId + uiSchema in ObjectFieldTemplate signature
  schema,
  uiSchema,
  fieldPathId,
  onAddProperty,
}: ObjectFieldTemplateProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);

  const isRoot = fieldPathId.path.length === 0;
  const hasAdditional =
    Boolean(schema.additionalProperties) &&
    isPlainObject(schema.additionalProperties);
  const canAdd = hasAdditional && !disabled && !readonly;
  const visibleProps = properties.filter((p) => !p.hidden);

  if (isRoot) {
    return (
      <div className="flex flex-col gap-4">
        {visibleProps.map((prop) => (
          <div key={prop.name}>{prop.content}</div>
        ))}
        {canAdd && (
          <div className="flex flex-col gap-3">
            {visibleProps.length === 0 && (
              <div className="rounded-lg border border-dashed bg-muted/20 py-4 text-center text-xs text-muted-foreground">
                {t("schemaForm.noEntries")}
              </div>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={onAddProperty}
            >
              <Plus data-icon="inline-start" />
              {t("schemaForm.addEntry")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  // Dictionary object (additionalProperties)
  if (hasAdditional) {
    return (
      <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/15">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/35 px-3.5 py-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              {title && (
                <span className="text-[13px] font-semibold text-foreground">
                  {formatFieldLabel(title)}
                </span>
              )}
              <Badge variant="muted" className="h-4.5 px-1.5 font-mono text-[10px] tabular-nums">
                {visibleProps.length}
              </Badge>
            </div>
            {description && (
              <span className="text-xs text-muted-foreground">
                {description}
              </span>
            )}
          </div>
          {canAdd && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="bg-card"
              onClick={onAddProperty}
            >
              <Plus data-icon="inline-start" />
              {t("schemaForm.addEntry")}
            </Button>
          )}
        </div>
        <div className="flex flex-col gap-3 p-3.5">
          {visibleProps.length === 0 ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {t("schemaForm.noEntries")}
            </p>
          ) : (
            visibleProps.map((prop) => (
              <div key={prop.name}>{prop.content}</div>
            ))
          )}
        </div>
      </div>
    );
  }

  // Nested structured object section (e.g. GetListOption)
  const uiOpts = (uiSchema?.["ui:options"] ?? {}) as { hideHeader?: boolean };
  const displayTitle = uiOpts.hideHeader ? "" : title ? formatFieldLabel(title) : "";
  return (
    <div
      className={cn(
        !uiOpts.hideHeader && "overflow-hidden rounded-xl border border-border/80 bg-muted/15",
      )}
    >
      {displayTitle && (
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 bg-muted/30 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/50"
          aria-expanded={!collapsed}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <span>{displayTitle}</span>
              {required && (
                <span className="text-destructive" aria-hidden="true">
                  *
                </span>
              )}
            </span>
            {description && (
              <span className="text-xs font-normal text-muted-foreground">
                {description}
              </span>
            )}
          </div>
          {collapsed ? (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          )}
        </button>
      )}
      {!collapsed && (
        <div
          className={cn(
            "flex flex-col gap-4",
            !uiOpts.hideHeader && "p-4",
            displayTitle && "border-t border-border/70",
          )}
        >
          {visibleProps.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("schemaForm.emptyObject")}
            </p>
          ) : (
            visibleProps.map((prop) => (
              <div key={prop.name}>{prop.content}</div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function WrapIfAdditionalTemplate({
  id,
  label,
  disabled,
  readonly,
  schema,
  onKeyRenameBlur,
  onRemoveProperty,
  children,
}: WrapIfAdditionalTemplateProps) {
  const { t } = useTranslation();
  const isAdditional = ADDITIONAL_PROPERTY_FLAG in schema;

  if (!isAdditional) {
    return <>{children}</>;
  }

  return (
    <div className="shadow-card overflow-hidden rounded-lg border border-border/80 bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 py-2">
        <Input
          key={label}
          id={`${id}-key`}
          defaultValue={label}
          aria-label={t("schemaForm.entryKey")}
          placeholder={t("schemaForm.entryKeyPlaceholder")}
          disabled={disabled || readonly}
          onBlur={onKeyRenameBlur}
          className="h-7 max-w-56 bg-background font-mono text-xs"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || readonly}
          aria-label={t("common.delete")}
          onClick={onRemoveProperty}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </div>
      <div className="p-3.5">{children}</div>
    </div>
  );
}

export function ArrayFieldTemplate({
  title,
  schema,
  items,
  canAdd,
  disabled,
  readonly,
  required,
  onAddClick,
}: ArrayFieldTemplateProps) {
  const { t } = useTranslation();
  const displayTitle = title ? formatFieldLabel(title) : "";

  return (
    <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/15">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/30 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            {displayTitle && (
              <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-foreground">
                <span>{displayTitle}</span>
                {required && (
                  <span className="text-destructive" aria-hidden="true">
                    *
                  </span>
                )}
              </span>
            )}
            <Badge variant="muted" className="h-4.5 px-1.5 font-mono text-[10px] tabular-nums">
              {t("schemaForm.itemsCount", { count: items.length })}
            </Badge>
          </div>
          {schema.description && (
            <span className="text-xs text-muted-foreground">
              {schema.description}
            </span>
          )}
        </div>
        {canAdd && !disabled && !readonly && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="bg-card"
            onClick={onAddClick}
          >
            <Plus data-icon="inline-start" />
            {t("schemaForm.addItem")}
          </Button>
        )}
      </div>

      <div className="p-3">
        {items.length === 0 ? (
          <p className="py-1.5 text-center text-xs text-muted-foreground">
            {t("schemaForm.noItems")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">{items}</div>
        )}
      </div>
    </div>
  );
}

export function ArrayFieldItemTemplate({
  children,
  buttonsProps,
  hasToolbar,
  index,
  itemKey,
}: ArrayFieldItemTemplateProps) {
  return (
    <div
      key={itemKey}
      className="flex items-start gap-2 rounded-lg border border-border/75 bg-card px-2.5 py-2"
    >
      <span className="mt-2 w-5 shrink-0 text-center font-mono text-[11px] text-muted-foreground tabular-nums">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
      {hasToolbar && (
        <div className="mt-1.5 flex shrink-0 items-center gap-0.5">
          <ArrayFieldItemButtonsTemplate {...buttonsProps} />
        </div>
      )}
    </div>
  );
}

export function ArrayFieldItemButtonsTemplate({
  disabled,
  readonly,
  hasMoveUp,
  hasMoveDown,
  hasCopy,
  hasRemove,
  onMoveUpItem,
  onMoveDownItem,
  onCopyItem,
  onRemoveItem,
}: ArrayFieldItemButtonsTemplateProps) {
  const { t } = useTranslation();
  return (
    <>
      {hasMoveUp && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || readonly}
          aria-label="Move up"
          onClick={onMoveUpItem}
          className="text-muted-foreground hover:text-foreground"
        >
          <ChevronUp />
        </Button>
      )}
      {hasMoveDown && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || readonly}
          aria-label="Move down"
          onClick={onMoveDownItem}
          className="text-muted-foreground hover:text-foreground"
        >
          <ChevronDown />
        </Button>
      )}
      {hasCopy && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || readonly}
          aria-label="Copy"
          onClick={onCopyItem}
          className="text-muted-foreground hover:text-foreground"
        >
          <Copy />
        </Button>
      )}
      {hasRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || readonly}
          aria-label={t("schemaForm.removeItem")}
          onClick={onRemoveItem}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 />
        </Button>
      )}
    </>
  );
}

export function MultiSchemaFieldTemplate({
  selector,
  optionSchemaField,
}: MultiSchemaFieldTemplateProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/15">
      <div className="border-b border-border/70 bg-muted/30 px-3.5 py-3">
        {selector}
      </div>
      <div className="p-3.5">{optionSchemaField}</div>
    </div>
  );
}

function AddButton({ onClick, disabled, className }: IconButtonProps) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      className={cn("bg-card", className)}
    >
      <Plus data-icon="inline-start" />
      {t("schemaForm.addItem")}
    </Button>
  );
}

function RemoveButton({ onClick, disabled }: IconButtonProps) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      disabled={disabled}
      aria-label={t("common.delete")}
      onClick={onClick}
      className="text-muted-foreground hover:text-destructive"
    >
      <Trash2 />
    </Button>
  );
}

function MoveUpButton({ onClick, disabled }: IconButtonProps) {
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      disabled={disabled}
      aria-label="Move up"
      onClick={onClick}
    >
      <ChevronUp />
    </Button>
  );
}

function MoveDownButton({ onClick, disabled }: IconButtonProps) {
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      disabled={disabled}
      aria-label="Move down"
      onClick={onClick}
    >
      <ChevronDown />
    </Button>
  );
}

function CopyButton({ onClick, disabled }: IconButtonProps) {
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      disabled={disabled}
      aria-label="Copy"
      onClick={onClick}
    >
      <Copy />
    </Button>
  );
}

function SubmitButton() {
  return null;
}

export const schemaFormTemplates = {
  ArrayFieldItemButtonsTemplate,
  ArrayFieldItemTemplate,
  ArrayFieldTemplate,
  BaseInputTemplate,
  ButtonTemplates: {
    AddButton,
    CopyButton,
    MoveDownButton,
    MoveUpButton,
    RemoveButton,
    SubmitButton,
  },
  DescriptionFieldTemplate,
  ErrorListTemplate,
  FieldErrorTemplate,
  FieldTemplate,
  MultiSchemaFieldTemplate,
  ObjectFieldTemplate,
  TitleFieldTemplate,
  WrapIfAdditionalTemplate,
};
