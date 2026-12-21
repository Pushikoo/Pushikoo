import { useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import type { JsonSchema } from "@/api/types";
import { resolveSchemaRef } from "@/api/mock/secretUtils";
import { isPlainObject, deepClone, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type SecretAction = "keep" | "clear" | "overwrite";

export interface JsonSchemaFormProps {
  schema: JsonSchema;
  rootSchema?: JsonSchema;
  value: unknown;
  onChange: (next: unknown) => void;
  setSecretPaths: string[];
  pathPrefix?: string;
  label?: string;
  required?: boolean;
  depth?: number;
}

function humanizeKey(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function getDefaultValue(schema: JsonSchema, root: JsonSchema): unknown {
  const r = resolveSchemaRef(schema, root);
  if (r.const !== undefined) return deepClone(r.const);
  if (r.default !== undefined) return deepClone(r.default);
  const variants = r.anyOf ?? r.oneOf;
  if (variants && variants.length > 0) {
    const nonNull =
      variants.find((v) => resolveSchemaRef(v, root).type !== "null") ??
      variants[0]!;
    return getDefaultValue(nonNull, root);
  }
  const primaryType = Array.isArray(r.type)
    ? r.type.find((x) => x !== "null")
    : r.type;
  if (primaryType === "object" || r.properties) {
    const obj: Record<string, unknown> = {};
    for (const [k, prop] of Object.entries(r.properties ?? {})) {
      const rp = resolveSchemaRef(prop, root);
      if (rp.writeOnly) continue;
      if (rp.const !== undefined) obj[k] = deepClone(rp.const);
      else if (rp.default !== undefined) obj[k] = deepClone(rp.default);
      else if (r.required?.includes(k)) obj[k] = getDefaultValue(rp, root);
    }
    return obj;
  }
  if (primaryType === "array") return [];
  if (primaryType === "boolean") return false;
  if (primaryType === "integer" || primaryType === "number") return 0;
  if (r.enum && r.enum.length > 0) return deepClone(r.enum[0]);
  return "";
}

function detectVariantIndex(
  value: unknown,
  variants: JsonSchema[],
  root: JsonSchema,
): number {
  if (value === null) {
    const nullIdx = variants.findIndex(
      (v) => resolveSchemaRef(v, root).type === "null",
    );
    return nullIdx >= 0 ? nullIdx : 0;
  }
  if (isPlainObject(value)) {
    for (let i = 0; i < variants.length; i++) {
      const rv = resolveSchemaRef(variants[i]!, root);
      if (!rv.properties) continue;
      const constEntry = Object.entries(rv.properties).find(
        ([, prop]) => resolveSchemaRef(prop, root).const !== undefined,
      );
      if (constEntry) {
        const [k, prop] = constEntry;
        if (value[k] === resolveSchemaRef(prop, root).const) return i;
      }
    }
  }
  for (let i = 0; i < variants.length; i++) {
    const rv = resolveSchemaRef(variants[i]!, root);
    if (rv.type === "string" && typeof value === "string") return i;
    if (
      (rv.type === "number" || rv.type === "integer") &&
      typeof value === "number"
    )
      return i;
    if (rv.type === "boolean" && typeof value === "boolean") return i;
    if (rv.type === "array" && Array.isArray(value)) return i;
  }
  return 0;
}

/**
 * Recursive JSON Schema form renderer with strict `writeOnly` semantics:
 * - Omitted (`undefined`) => Keep existing secret
 * - Explicit `null` => Clear existing secret
 * - String value => Overwrite existing secret
 */
export function JsonSchemaForm({
  schema,
  rootSchema,
  value,
  onChange,
  setSecretPaths,
  pathPrefix = "",
  label,
  required = false,
  depth = 0,
}: JsonSchemaFormProps) {
  const { t } = useTranslation();
  const root = rootSchema ?? schema;
  const resolved = resolveSchemaRef(schema, root);
  const displayLabel = label ?? resolved.title ?? "";

  // 1. writeOnly secret string field
  if (resolved.writeOnly) {
    return (
      <WriteOnlySecretField
        label={displayLabel}
        description={resolved.description}
        required={required}
        isSet={pathPrefix ? setSecretPaths.includes(pathPrefix) : false}
        value={value}
        onChange={onChange}
        fieldId={pathPrefix || displayLabel}
      />
    );
  }

  // 2. Discriminated union (anyOf / oneOf)
  const variants = resolved.anyOf ?? resolved.oneOf;
  if (variants && variants.length > 0) {
    const activeIdx = detectVariantIndex(value, variants, root);
    const activeVariant = resolveSchemaRef(variants[activeIdx]!, root);

    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {displayLabel && (
              <Label className="text-sm font-medium">{displayLabel}</Label>
            )}
            {required && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                {t("common.required")}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {variants.map((v, idx) => {
              const rv = resolveSchemaRef(v, root);
              const vLabel =
                rv.title ??
                (rv.type === "null"
                  ? t("schemaForm.nullValue")
                  : String(rv.type ?? idx + 1));
              return (
                <Button
                  key={idx}
                  type="button"
                  size="sm"
                  variant={idx === activeIdx ? "default" : "outline"}
                  className="h-7 text-xs px-2.5"
                  onClick={() => {
                    onChange(
                      rv.type === "null"
                        ? null
                        : getDefaultValue(rv, root),
                    );
                  }}
                >
                  {vLabel}
                </Button>
              );
            })}
          </div>
        </div>
        {resolved.description && (
          <p className="text-xs text-muted-foreground">{resolved.description}</p>
        )}
        <div className="rounded-md border bg-muted/20 p-3">
          {activeVariant.type === "null" ? (
            <span className="text-xs text-muted-foreground">
              {t("schemaForm.nullValue")}
            </span>
          ) : (
            <JsonSchemaForm
              schema={activeVariant}
              rootSchema={root}
              value={value}
              onChange={onChange}
              setSecretPaths={setSecretPaths}
              pathPrefix={pathPrefix}
              depth={depth + 1}
            />
          )}
        </div>
      </div>
    );
  }

  const primaryType = Array.isArray(resolved.type)
    ? resolved.type.find((x) => x !== "null") ?? resolved.type[0]
    : resolved.type;

  // 3. Object (properties and/or additionalProperties dictionary)
  if (
    primaryType === "object" ||
    resolved.properties ||
    (resolved.additionalProperties && isPlainObject(resolved.additionalProperties))
  ) {
    const objVal = isPlainObject(value) ? value : {};
    const props = resolved.properties ?? {};
    const propEntries = Object.entries(props);
    const reqSet = new Set(resolved.required ?? []);
    const hasDict =
      Boolean(resolved.additionalProperties) &&
      isPlainObject(resolved.additionalProperties);
    const dictSchema = hasDict
      ? (resolved.additionalProperties as JsonSchema)
      : null;

    if (propEntries.length === 0 && !hasDict) {
      return (
        <p className="text-xs text-muted-foreground py-2">
          {t("schemaForm.emptyObject")}
        </p>
      );
    }

    const reservedKeys = new Set(Object.keys(props));
    const dictEntries = hasDict
      ? Object.entries(objVal).filter(([k]) => !reservedKeys.has(k))
      : [];

    const updateProperty = (key: string, nextPropValue: unknown) => {
      const nextObj = { ...objVal };
      if (nextPropValue === undefined) {
        delete nextObj[key];
      } else {
        nextObj[key] = nextPropValue;
      }
      onChange(nextObj);
    };

    const addDictEntry = () => {
      if (!dictSchema) return;
      let idx = dictEntries.length + 1;
      let candidate = `entry_${idx}`;
      while (candidate in objVal) {
        idx++;
        candidate = `entry_${idx}`;
      }
      const nextObj = {
        ...objVal,
        [candidate]: getDefaultValue(dictSchema, root),
      };
      onChange(nextObj);
    };

    const renameDictEntry = (oldKey: string, newKeyRaw: string) => {
      const newKey = newKeyRaw.trim();
      if (!newKey || newKey === oldKey) return;
      if (newKey in objVal || reservedKeys.has(newKey)) return;
      const nextObj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(objVal)) {
        nextObj[k === oldKey ? newKey : k] = v;
      }
      onChange(nextObj);
    };

    const removeDictEntry = (key: string) => {
      const nextObj = { ...objVal };
      delete nextObj[key];
      onChange(nextObj);
    };

    return (
      <div
        className={cn(
          "space-y-4",
          depth > 0 && "pl-3 border-l-2 border-border/70",
        )}
      >
        {depth > 0 && displayLabel && (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Label className="text-sm font-medium">{displayLabel}</Label>
              {required && (
                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                  {t("common.required")}
                </Badge>
              )}
            </div>
            {resolved.description && (
              <p className="text-xs text-muted-foreground">
                {resolved.description}
              </p>
            )}
          </div>
        )}

        {propEntries.length > 0 && (
          <div className="space-y-4">
            {propEntries.map(([key, propSchema]) => {
              const childPath = pathPrefix ? `${pathPrefix}.${key}` : key;
              const rp = resolveSchemaRef(propSchema, root);
              return (
                <JsonSchemaForm
                  key={key}
                  schema={rp}
                  rootSchema={root}
                  value={objVal[key]}
                  onChange={(next) => updateProperty(key, next)}
                  setSecretPaths={setSecretPaths}
                  pathPrefix={childPath}
                  label={rp.title ?? humanizeKey(key)}
                  required={reqSet.has(key)}
                  depth={depth + 1}
                />
              );
            })}
          </div>
        )}

        {hasDict && dictSchema && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <Label className="text-sm font-medium">
                    {displayLabel || t("schemaForm.dictBadge")}
                  </Label>
                  <Badge variant="muted" className="text-[10px] px-1.5 py-0">
                    {t("schemaForm.dictBadge")}
                  </Badge>
                </div>
                {resolved.description && (
                  <p className="text-xs text-muted-foreground">
                    {resolved.description}
                  </p>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={addDictEntry}
              >
                <Plus className="h-3.5 w-3.5" />
                {t("schemaForm.addEntry")}
              </Button>
            </div>

            {dictEntries.length === 0 ? (
              <div className="rounded-md border border-dashed py-5 text-center text-xs text-muted-foreground">
                {t("schemaForm.noEntries")}
              </div>
            ) : (
              <div className="space-y-3">
                {dictEntries.map(([entryKey, entryVal]) => {
                  const childPath = pathPrefix
                    ? `${pathPrefix}.${entryKey}`
                    : entryKey;
                  return (
                    <DictEntryCard
                      key={entryKey}
                      entryKey={entryKey}
                      value={entryVal}
                      schema={dictSchema}
                      rootSchema={root}
                      setSecretPaths={setSecretPaths}
                      pathPrefix={childPath}
                      onRename={(nextKey) => renameDictEntry(entryKey, nextKey)}
                      onChange={(next) => updateProperty(entryKey, next)}
                      onRemove={() => removeDictEntry(entryKey)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // 4. Array
  if (primaryType === "array") {
    const arr = Array.isArray(value) ? value : [];
    const itemSchema = resolved.items ?? { type: "string" };

    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              {displayLabel && (
                <Label className="text-sm font-medium">{displayLabel}</Label>
              )}
              <Badge variant="muted" className="text-[10px] px-1.5 py-0">
                {t("schemaForm.itemsCount", { count: arr.length })}
              </Badge>
            </div>
            {resolved.description && (
              <p className="text-xs text-muted-foreground">
                {resolved.description}
              </p>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange([...arr, getDefaultValue(itemSchema, root)])}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("schemaForm.addItem")}
          </Button>
        </div>

        {arr.length === 0 ? (
          <div className="rounded-md border border-dashed py-4 text-center text-xs text-muted-foreground">
            {t("schemaForm.noItems")}
          </div>
        ) : (
          <div className="space-y-2">
            {arr.map((item, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 rounded-md border bg-muted/15 p-2.5"
              >
                <div className="flex-1 min-w-0">
                  <JsonSchemaForm
                    schema={itemSchema}
                    rootSchema={root}
                    value={item}
                    onChange={(next) => {
                      const copy = [...arr];
                      copy[idx] = next;
                      onChange(copy);
                    }}
                    setSecretPaths={setSecretPaths}
                    pathPrefix={pathPrefix ? `${pathPrefix}.${idx}` : String(idx)}
                    depth={depth + 1}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("schemaForm.removeItem")}
                  onClick={() => onChange(arr.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 5. Const (read-only)
  if (resolved.const !== undefined) {
    return (
      <div className="space-y-1.5">
        {displayLabel && (
          <Label className="text-sm font-medium">{displayLabel}</Label>
        )}
        <Input value={String(resolved.const)} readOnly disabled />
        <p className="text-xs text-muted-foreground">
          {resolved.description ?? t("schemaForm.constReadonly")}
        </p>
      </div>
    );
  }

  // 6. Enum select
  if (Array.isArray(resolved.enum) && resolved.enum.length > 0) {
    const strValue = value !== undefined && value !== null ? String(value) : "";
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          {displayLabel && (
            <Label className="text-sm font-medium">{displayLabel}</Label>
          )}
          {required && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              {t("common.required")}
            </Badge>
          )}
        </div>
        <Select
          value={strValue}
          onValueChange={(v) => {
            const matched = resolved.enum?.find((opt) => String(opt) === v);
            onChange(matched ?? v);
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("schemaForm.pickOption")} />
          </SelectTrigger>
          <SelectContent>
            {resolved.enum.map((opt) => (
              <SelectItem key={String(opt)} value={String(opt)}>
                {String(opt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {resolved.description && (
          <p className="text-xs text-muted-foreground">{resolved.description}</p>
        )}
      </div>
    );
  }

  // 7. Boolean switch
  if (primaryType === "boolean") {
    const checked = Boolean(value ?? resolved.default ?? false);
    const id = pathPrefix || displayLabel;
    return (
      <div className="flex items-center justify-between gap-4 rounded-md border bg-card px-3 py-2.5">
        <div className="space-y-0.5 min-w-0">
          <Label htmlFor={id} className="text-sm font-medium cursor-pointer">
            {displayLabel}
          </Label>
          {resolved.description && (
            <p className="text-xs text-muted-foreground">
              {resolved.description}
            </p>
          )}
        </div>
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </div>
    );
  }

  // 8. Integer / Number
  if (primaryType === "integer" || primaryType === "number") {
    const id = pathPrefix || displayLabel;
    const strVal =
      typeof value === "number" && !Number.isNaN(value) ? String(value) : "";
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          {displayLabel && (
            <Label htmlFor={id} className="text-sm font-medium">
              {displayLabel}
            </Label>
          )}
          {required && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              {t("common.required")}
            </Badge>
          )}
        </div>
        <Input
          id={id}
          type="number"
          min={resolved.minimum}
          max={resolved.maximum}
          step={primaryType === "integer" ? 1 : "any"}
          value={strVal}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") {
              onChange(undefined);
            } else {
              const num =
                primaryType === "integer" ? parseInt(raw, 10) : Number(raw);
              onChange(Number.isNaN(num) ? undefined : num);
            }
          }}
        />
        {resolved.description && (
          <p className="text-xs text-muted-foreground">{resolved.description}</p>
        )}
      </div>
    );
  }

  // 9. Default string input
  const id = pathPrefix || displayLabel;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        {displayLabel && (
          <Label htmlFor={id} className="text-sm font-medium">
            {displayLabel}
          </Label>
        )}
        {required && (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
            {t("common.required")}
          </Badge>
        )}
      </div>
      <Input
        id={id}
        type="text"
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {resolved.description && (
        <p className="text-xs text-muted-foreground">{resolved.description}</p>
      )}
    </div>
  );
}

function WriteOnlySecretField({
  label,
  description,
  required,
  isSet,
  value,
  onChange,
  fieldId,
}: {
  label: string;
  description?: string;
  required: boolean;
  isSet: boolean;
  value: unknown;
  onChange: (next: unknown) => void;
  fieldId: string;
}) {
  const { t } = useTranslation();

  // Derive action directly from controlled value:
  // undefined => keep, null => clear, string => overwrite
  const action: SecretAction =
    value === null
      ? "clear"
      : typeof value === "string"
        ? "overwrite"
        : "keep";

  const setAction = (next: SecretAction) => {
    if (next === "keep") onChange(undefined);
    else if (next === "clear") onChange(null);
    else onChange("");
  };

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
          <Label htmlFor={fieldId} className="text-sm font-medium">
            {label}
          </Label>
          <Badge variant="muted" className="text-[10px] px-1.5 py-0">
            {t("schemaForm.writeOnlyBadge")}
          </Badge>
          {required && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              {t("common.required")}
            </Badge>
          )}
          <Badge
            variant={isSet ? "success" : "muted"}
            className="text-[10px] px-1.5 py-0"
          >
            {isSet ? t("schemaForm.secretSet") : t("schemaForm.secretNotSet")}
          </Badge>
        </div>

        {isSet && (
          <div
            className="inline-flex rounded-md border bg-background p-0.5"
            role="group"
            aria-label={label}
          >
            {(["keep", "clear", "overwrite"] as SecretAction[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setAction(mode)}
                className={cn(
                  "rounded-sm px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer",
                  action === mode
                    ? mode === "clear"
                      ? "bg-destructive text-destructive-foreground"
                      : "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode === "keep"
                  ? t("schemaForm.secretActionKeep")
                  : mode === "clear"
                    ? t("schemaForm.secretActionClear")
                    : t("schemaForm.secretActionOverwrite")}
              </button>
            ))}
          </div>
        )}
      </div>

      {description && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}

      {isSet && action === "keep" && (
        <p className="text-xs text-muted-foreground italic">
          {t("schemaForm.secretKeepHint")}
        </p>
      )}

      {isSet && action === "clear" && (
        <p className="text-xs text-destructive">
          {t("schemaForm.secretClearHint")}
        </p>
      )}

      {(!isSet || action === "overwrite") && (
        <Input
          id={fieldId}
          type="password"
          autoComplete="new-password"
          value={typeof value === "string" ? value : ""}
          placeholder={
            isSet
              ? t("schemaForm.secretOverwritePlaceholder")
              : t("schemaForm.secretNewPlaceholder")
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function DictEntryCard({
  entryKey,
  value,
  schema,
  rootSchema,
  setSecretPaths,
  pathPrefix,
  onRename,
  onChange,
  onRemove,
}: {
  entryKey: string;
  value: unknown;
  schema: JsonSchema;
  rootSchema: JsonSchema;
  setSecretPaths: string[];
  pathPrefix: string;
  onRename: (nextKey: string) => void;
  onChange: (next: unknown) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [draftKey, setDraftKey] = useState(entryKey);

  return (
    <div className="rounded-md border bg-card p-3 space-y-3">
      <div className="flex items-center gap-2">
        <Input
          value={draftKey}
          aria-label={t("schemaForm.entryKey")}
          placeholder={t("schemaForm.entryKeyPlaceholder")}
          onChange={(e) => setDraftKey(e.target.value)}
          onBlur={() => {
            if (draftKey.trim() && draftKey.trim() !== entryKey) {
              onRename(draftKey.trim());
            } else {
              setDraftKey(entryKey);
            }
          }}
          className="h-8 font-mono text-xs max-w-[220px]"
        />
        <div className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("common.delete")}
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
        </Button>
      </div>
      <JsonSchemaForm
        schema={schema}
        rootSchema={rootSchema}
        value={value}
        onChange={onChange}
        setSecretPaths={setSecretPaths}
        pathPrefix={pathPrefix}
        depth={1}
      />
    </div>
  );
}
