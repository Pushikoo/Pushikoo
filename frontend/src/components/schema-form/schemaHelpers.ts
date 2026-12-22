import type { ErrorTransformer, RJSFSchema, UiSchema } from "@rjsf/utils";
import type { TFunction } from "i18next";
import { parseSecretPath } from "@/lib/secretPath";
import { deepClone, isPlainObject } from "@/lib/utils";

export interface SchemaFormContext {
  setSecretPaths: string[];
  rootSchema: RJSFSchema;
  t: TFunction;
  /** Keep track of current secret actions for validation clarity */
  readOnly?: boolean;
}

export function humanizeKey(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

export function resolveSchemaNode(
  schema: RJSFSchema,
  root: RJSFSchema,
  seen = new Set<string>(),
): RJSFSchema {
  if (!schema || typeof schema !== "object") return {};
  const ref = schema.$ref;
  if (typeof ref === "string" && ref.startsWith("#/") && !seen.has(ref)) {
    seen.add(ref);
    const parts = ref.slice(2).split("/");
    let cur: unknown = root;
    for (const part of parts) {
      if (isPlainObject(cur)) {
        cur = cur[part.replace(/~1/g, "/").replace(/~0/g, "~")];
      } else {
        cur = undefined;
        break;
      }
    }
    if (isPlainObject(cur)) {
      const resolved = resolveSchemaNode(cur as RJSFSchema, root, seen);
      const { $ref: _ignored, ...rest } = schema;
      void _ignored;
      return { ...resolved, ...rest };
    }
  }
  return schema;
}

export function isNullSchema(schema: RJSFSchema, root: RJSFSchema): boolean {
  const r = resolveSchemaNode(schema, root);
  return r.type === "null";
}

/**
 * Detects Pydantic-style optional schemas:
 * - `anyOf: [T, { type: "null" }]` or `oneOf: [T, { type: "null" }]`
 * - `type: ["string", "null"]`
 */
export function getNullableInfo(
  schema: RJSFSchema,
  root: RJSFSchema,
): { nonNullSchema: RJSFSchema; defaultIsNull: boolean } | null {
  const r = resolveSchemaNode(schema, root);

  const variants = (r.anyOf ?? r.oneOf) as RJSFSchema[] | undefined;
  if (Array.isArray(variants) && variants.length === 2) {
    const nullBranch = variants.find((v) => isNullSchema(v, root));
    const nonNullBranch = variants.find((v) => !isNullSchema(v, root));
    if (nullBranch && nonNullBranch) {
      const resolvedNonNull = resolveSchemaNode(nonNullBranch, root);
      const { anyOf: _a, oneOf: _o, default: outerDefault, ...outerMeta } = r;
      void _a;
      void _o;
      const nonNullSchema: RJSFSchema = {
        ...resolvedNonNull,
        ...outerMeta,
        type: resolvedNonNull.type ?? outerMeta.type,
        ...(outerDefault !== undefined && outerDefault !== null
          ? { default: outerDefault }
          : {}),
        ...(outerMeta.writeOnly || resolvedNonNull.writeOnly
          ? { writeOnly: true }
          : {}),
      };
      return {
        nonNullSchema,
        defaultIsNull: outerDefault === null || outerDefault === undefined,
      };
    }
  }

  if (Array.isArray(r.type) && r.type.length === 2 && r.type.includes("null")) {
    const nonNullType = r.type.find((t) => t !== "null");
    if (nonNullType) {
      const { default: outerDefault, ...outerMeta } = r;
      return {
        nonNullSchema: {
          ...outerMeta,
          type: nonNullType,
          ...(outerDefault !== undefined && outerDefault !== null
            ? { default: outerDefault }
            : {}),
        },
        defaultIsNull: outerDefault === null || outerDefault === undefined,
      };
    }
  }

  return null;
}

export function getDefaultForSchema(
  schema: RJSFSchema,
  root: RJSFSchema,
): unknown {
  const r = resolveSchemaNode(schema, root);
  if (r.const !== undefined) return deepClone(r.const);
  if (r.default !== undefined && r.default !== null) return deepClone(r.default);

  const nullable = getNullableInfo(r, root);
  if (nullable) {
    return getDefaultForSchema(nullable.nonNullSchema, root);
  }

  const variants = (r.anyOf ?? r.oneOf) as RJSFSchema[] | undefined;
  if (Array.isArray(variants) && variants.length > 0) {
    const nonNull = variants.find((v) => !isNullSchema(v, root)) ?? variants[0]!;
    return getDefaultForSchema(nonNull, root);
  }

  const primaryType = Array.isArray(r.type)
    ? r.type.find((x) => x !== "null")
    : r.type;

  if (primaryType === "object" || r.properties) {
    const obj: Record<string, unknown> = {};
    for (const [k, prop] of Object.entries(r.properties ?? {})) {
      if (typeof prop !== "object" || prop === null) continue;
      const rp = resolveSchemaNode(prop as RJSFSchema, root);
      const rpNullable = getNullableInfo(rp, root);
      if (rp.writeOnly || rpNullable?.nonNullSchema.writeOnly) continue;
      if (rp.const !== undefined) obj[k] = deepClone(rp.const);
      else if (rp.default !== undefined) obj[k] = deepClone(rp.default);
      else if (r.required?.includes(k)) obj[k] = getDefaultForSchema(rp, root);
    }
    return obj;
  }
  if (primaryType === "array") return [];
  if (primaryType === "boolean") return false;
  if (primaryType === "integer" || primaryType === "number") return 0;
  if (Array.isArray(r.enum) && r.enum.length > 0) return deepClone(r.enum[0]);
  return "";
}

const SCHEMA_MAP_KEYS = new Set([
  "properties",
  "$defs",
  "definitions",
  "patternProperties",
]);

const SCHEMA_SINGLE_KEYS = new Set([
  "additionalProperties",
  "if",
  "then",
  "else",
  "not",
  "contains",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
]);

const SCHEMA_ARRAY_KEYS = new Set(["anyOf", "oneOf", "allOf", "prefixItems"]);

function getI18nCandidates(locale: string): string[] {
  const normalized = locale.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return [];
  const primary = normalized.split("-")[0]!;
  return primary && primary !== normalized ? [normalized, primary] : [normalized];
}

function pickLocalizedText(
  i18nMap: Record<string, unknown>,
  field: "title" | "description",
  candidates: string[],
): string | undefined {
  if (candidates.length === 0) return undefined;
  const lowerEntries = new Map<string, Record<string, unknown>>();
  for (const [k, v] of Object.entries(i18nMap)) {
    if (isPlainObject(v)) {
      lowerEntries.set(k.trim().toLowerCase().replace(/_/g, "-"), v);
    }
  }
  for (const tag of candidates) {
    const entry = lowerEntries.get(tag);
    const val = entry?.[field];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

/**
 * Purely clones a JSON Schema and replaces each sub-schema's `title` /
 * `description` from its `x-i18n` annotations (full BCP-47 tag -> primary
 * subtag -> original text, field-by-field fallback), stripping `x-i18n`.
 * Must run BEFORE `prepareSchemaForRjsf` so `$ref` outer overrides beat
 * referenced definitions.
 */
export function localizeSchema(
  schema: RJSFSchema,
  locale?: string,
): RJSFSchema {
  if (!schema || typeof schema !== "object") return schema;
  const candidates = getI18nCandidates(locale ?? "");

  const visit = (node: RJSFSchema): RJSFSchema => {
    const out: Record<string, unknown> = {};
    let i18nMap: Record<string, unknown> | undefined;

    for (const [key, value] of Object.entries(node)) {
      if (key === "x-i18n") {
        if (isPlainObject(value)) {
          i18nMap = value;
        }
        continue;
      }

      if (SCHEMA_MAP_KEYS.has(key) && isPlainObject(value)) {
        const nextMap: Record<string, unknown> = {};
        for (const [entryKey, entryVal] of Object.entries(value)) {
          nextMap[entryKey] = isPlainObject(entryVal)
            ? visit(entryVal as RJSFSchema)
            : deepClone(entryVal);
        }
        out[key] = nextMap;
      } else if (key === "items") {
        if (Array.isArray(value)) {
          out[key] = value.map((item) =>
            isPlainObject(item) ? visit(item as RJSFSchema) : deepClone(item),
          );
        } else if (isPlainObject(value)) {
          out[key] = visit(value as RJSFSchema);
        } else {
          out[key] = deepClone(value);
        }
      } else if (SCHEMA_SINGLE_KEYS.has(key)) {
        out[key] = isPlainObject(value)
          ? visit(value as RJSFSchema)
          : deepClone(value);
      } else if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(value)) {
        out[key] = value.map((item) =>
          isPlainObject(item) ? visit(item as RJSFSchema) : deepClone(item),
        );
      } else {
        // Non-schema keywords (default, examples, const, enum, etc.) are cloned untouched
        out[key] = deepClone(value);
      }
    }

    if (i18nMap) {
      const nextTitle = pickLocalizedText(i18nMap, "title", candidates);
      if (nextTitle !== undefined) out.title = nextTitle;
      const nextDesc = pickLocalizedText(i18nMap, "description", candidates);
      if (nextDesc !== undefined) out.description = nextDesc;
    }

    return out as RJSFSchema;
  };

  return visit(schema);
}

/**
 * Recursively unwraps Pydantic-style `anyOf`/`oneOf: [T, { type: "null" }]`
 * into `{ ...T }` with `type: [T.type, "null"]` and a non-standard flag so RJSF
 * never routes simple optional fields through `AnyOfField` (which appends `XxxOf`
 * to `fieldPathId.path` and renders ugly raw type-switcher pills).
 */
export function prepareSchemaForRjsf(
  schema: RJSFSchema,
  root?: RJSFSchema,
  visited = new Map<object, RJSFSchema>(),
): RJSFSchema {
  if (!schema || typeof schema !== "object") return schema;
  const rRoot = root ?? schema;
  if (visited.has(schema)) return visited.get(schema)!;

  const resolved = resolveSchemaNode(schema, rRoot);
  const nullable = getNullableInfo(resolved, rRoot);
  if (nullable) {
    const inner = prepareSchemaForRjsf(nullable.nonNullSchema, rRoot, visited);
    const innerType = inner.type;
    const mergedType =
      typeof innerType === "string" && innerType !== "null"
        ? ([innerType, "null"] as RJSFSchema["type"])
        : Array.isArray(innerType) && !innerType.includes("null")
          ? ([...innerType, "null"] as RJSFSchema["type"])
          : innerType;
    const { anyOf: _a, oneOf: _o, default: outerDefault, ...outerMeta } = resolved;
    void _a;
    void _o;
    const isWriteOnly = Boolean(outerMeta.writeOnly || inner.writeOnly);
    const result: RJSFSchema = {
      ...inner,
      ...outerMeta,
      type: mergedType,
      title: outerMeta.title ?? inner.title,
      description: outerMeta.description ?? inner.description,
      ...(isWriteOnly ? { writeOnly: true } : {}),
      ...(outerDefault !== undefined && !(isWriteOnly && outerDefault === null)
        ? { default: outerDefault }
        : {}),
      ...(!isWriteOnly ? { __pushikooNullable: true } : {}),
    };
    if (isWriteOnly && result.default === null) {
      delete result.default;
    }
    visited.set(schema, result);
    return result;
  }

  const out: RJSFSchema = { ...schema };
  if (resolved.writeOnly && out.default === null) {
    delete out.default;
  }
  visited.set(schema, out);

  if (out.$defs && isPlainObject(out.$defs)) {
    const nextDefs: Record<string, RJSFSchema | boolean> = {};
    for (const [k, v] of Object.entries(out.$defs)) {
      nextDefs[k] =
        typeof v === "object" && v !== null
          ? prepareSchemaForRjsf(v as RJSFSchema, rRoot, visited)
          : (v as boolean);
    }
    out.$defs = nextDefs;
  }

  if (out.definitions && isPlainObject(out.definitions)) {
    const nextDefs: Record<string, RJSFSchema | boolean> = {};
    for (const [k, v] of Object.entries(out.definitions)) {
      nextDefs[k] =
        typeof v === "object" && v !== null
          ? prepareSchemaForRjsf(v as RJSFSchema, rRoot, visited)
          : (v as boolean);
    }
    out.definitions = nextDefs;
  }

  if (out.properties && isPlainObject(out.properties)) {
    const nextProps: Record<string, RJSFSchema | boolean> = {};
    for (const [k, v] of Object.entries(out.properties)) {
      nextProps[k] =
        typeof v === "object" && v !== null
          ? prepareSchemaForRjsf(v as RJSFSchema, rRoot, visited)
          : (v as boolean);
    }
    out.properties = nextProps;
  }

  if (out.additionalProperties && isPlainObject(out.additionalProperties)) {
    out.additionalProperties = prepareSchemaForRjsf(
      out.additionalProperties as RJSFSchema,
      rRoot,
      visited,
    );
  }

  if (out.items && isPlainObject(out.items) && !Array.isArray(out.items)) {
    out.items = prepareSchemaForRjsf(out.items as RJSFSchema, rRoot, visited);
  }

  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const arr = out[key];
    if (Array.isArray(arr)) {
      out[key] = arr.map((item) =>
        typeof item === "object" && item !== null
          ? prepareSchemaForRjsf(item as RJSFSchema, rRoot, visited)
          : item,
      );
    }
  }

  return out;
}

/**
 * Removes keys whose value is `undefined` while preserving explicit `null`,
 * empty strings, numbers, booleans, arrays, and objects (so `writeOnly` "keep"
 * truly omits the key from payloads, while "clear" retains `null`).
 */
export function stripUndefinedKeys<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedKeys(item)) as unknown as T;
  }
  if (isPlainObject(val)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = stripUndefinedKeys(v);
      }
    }
    return out as T;
  }
  return val;
}

/**
 * Builds an RJSF UiSchema recursively from a JSON Schema:
 * - Routes `writeOnly` fields to our strict Keep/Clear/Overwrite `secretField`
 * - Routes Pydantic-style nullable fields (`[T, null]`) to our clean `nullableField`
 * - Adds friendly options (no auto-rendered redundant submit button, clean titles)
 */
export function buildUiSchema(
  schema: RJSFSchema,
  root: RJSFSchema,
  visited = new Set<object>(),
): UiSchema {
  if (!schema || typeof schema !== "object") return {};
  const r = resolveSchemaNode(schema, root);
  if (visited.has(r)) return {};

  const nextVisited = new Set(visited);
  nextVisited.add(r);

  if (r.writeOnly) {
    return {
      "ui:field": "secretField",
    };
  }

  const isFlaggedNullable = Boolean(r.__pushikooNullable);
  const nullable = isFlaggedNullable ? null : getNullableInfo(r, root);
  if (isFlaggedNullable || nullable) {
    const nonNullType = Array.isArray(r.type)
      ? r.type.find((t) => t !== "null")
      : r.type;
    const baseInnerSchema: RJSFSchema = nullable
      ? nullable.nonNullSchema
      : {
          ...r,
          type: nonNullType,
          __pushikooNullable: undefined,
        };
    const innerUi = buildUiSchema(baseInnerSchema, root, nextVisited);
    return {
      "ui:field": "nullableField",
      "ui:options": {
        label: true,
        innerUiSchema: innerUi,
        nullableSchema: baseInnerSchema,
      },
    };
  }

  const ui: UiSchema = {
    "ui:submitButtonOptions": { norender: true },
  };

  if (r.const !== undefined) {
    ui["ui:readonly"] = true;
  }

  if (r.properties && isPlainObject(r.properties)) {
    for (const [key, propSchema] of Object.entries(r.properties)) {
      if (typeof propSchema !== "object" || propSchema === null) continue;
      const childUi = buildUiSchema(propSchema as RJSFSchema, root, nextVisited);
      if (Object.keys(childUi).length > 0) {
        ui[key] = childUi;
      }
    }
  }

  if (r.additionalProperties && isPlainObject(r.additionalProperties)) {
    const apUi = buildUiSchema(
      r.additionalProperties as RJSFSchema,
      root,
      nextVisited,
    );
    ui.additionalProperties = apUi;
    ui["ui:options"] = {
      ...(ui["ui:options"] ?? {}),
      expandable: true,
    };
  }

  if (r.items && isPlainObject(r.items) && !Array.isArray(r.items)) {
    const itemUi = buildUiSchema(r.items as RJSFSchema, root, nextVisited);
    ui.items = itemUi;
  }

  const variants = (r.anyOf ?? r.oneOf) as RJSFSchema[] | undefined;
  if (Array.isArray(variants) && variants.length > 0) {
    const key = r.anyOf ? "anyOf" : "oneOf";
    ui[key] = variants.map((v) => {
      if (typeof v !== "object" || v === null) return {};
      const rv = resolveSchemaNode(v, root);
      const branchUi = buildUiSchema(rv, root, nextVisited);
      // Hide duplicate nested header & redundant const discriminator inside branch selector
      const branchOpts = {
        ...((branchUi["ui:options"] as Record<string, unknown>) ?? {}),
        hideHeader: true,
      };
      if (rv.properties && isPlainObject(rv.properties)) {
        for (const [pk, pv] of Object.entries(rv.properties)) {
          if (typeof pv === "object" && pv !== null) {
            const rpv = resolveSchemaNode(pv as RJSFSchema, root);
            if (rpv.const !== undefined) {
              branchUi[pk] = {
                ...((branchUi[pk] as UiSchema) ?? {}),
                "ui:widget": "hidden",
              };
            }
          }
        }
      }
      return { ...branchUi, "ui:options": branchOpts };
    });
  }

  return ui;
}

/**
 * Localizes AJV errors into clean, human-readable messages and ignores
 * missing-required errors for `writeOnly` fields already stored on the host.
 */
export function createErrorTransformer(
  t: TFunction,
  setSecretPaths: string[],
  rootSchema?: RJSFSchema,
): ErrorTransformer {
  // RJSF's `err.property` uses unescaped `.` separators (and already includes
  // `missingProperty` for `required` errors). Normalize backend-escaped paths
  // via `parseSecretPath` so `m.x\.y.k` matches `.m.x.y.k` and `m.a\\b.k`
  // matches `.m.a\b.k`.
  const normalizedSecretSet = new Set(
    setSecretPaths.map((p) => parseSecretPath(p).join(".")),
  );

  const matchesWriteOnly = (
    node: RJSFSchema | undefined,
    segments: string[],
    idx: number,
  ): boolean => {
    if (!node || !rootSchema) return false;
    const resolved = resolveSchemaNode(node, rootSchema);
    const nullable = getNullableInfo(resolved, rootSchema);
    const effective = nullable?.nonNullSchema ?? resolved;

    if (idx >= segments.length) {
      return Boolean(resolved.writeOnly || effective.writeOnly);
    }

    const part = segments[idx]!;
    if (
      effective.properties &&
      isPlainObject(effective.properties) &&
      part in effective.properties
    ) {
      if (
        matchesWriteOnly(
          effective.properties[part] as RJSFSchema,
          segments,
          idx + 1,
        )
      ) {
        return true;
      }
    }

    if (
      effective.additionalProperties &&
      isPlainObject(effective.additionalProperties)
    ) {
      const addl = effective.additionalProperties as RJSFSchema;
      // Dictionary keys may themselves contain dots, so try consuming 1..N segments.
      for (let end = idx + 1; end <= segments.length; end++) {
        if (matchesWriteOnly(addl, segments, end)) {
          return true;
        }
      }
    }

    if (
      effective.items &&
      isPlainObject(effective.items) &&
      !Array.isArray(effective.items) &&
      /^\d+$/.test(part)
    ) {
      if (matchesWriteOnly(effective.items as RJSFSchema, segments, idx + 1)) {
        return true;
      }
    }

    const variants = (effective.anyOf ?? effective.oneOf) as
      | RJSFSchema[]
      | undefined;
    if (Array.isArray(variants)) {
      for (const variant of variants) {
        if (matchesWriteOnly(variant, segments, idx)) {
          return true;
        }
      }
    }

    return false;
  };

  const isWriteOnlyPath = (rawPath: string): boolean => {
    if (!rootSchema) return false;
    const parts = rawPath
      .replace(/^\./, "")
      .replace(/\[(\d+)\]/g, ".$1")
      .replace(/^\./, "")
      .split(".")
      .filter(Boolean);
    return matchesWriteOnly(rootSchema, parts, 0);
  };

  return (errors) => {
    const filtered = errors.filter((err) => {
      if (err.name === "required" && typeof err.params?.missingProperty === "string") {
        // RJSF v6 `err.property` already includes `missingProperty`
        // (e.g. "top_saved" at root, ".m.x.y.k" inside a dictionary).
        const normalizedProp = (err.property ?? "").replace(/^\./, "");
        const fullPath = normalizedProp || err.params.missingProperty;
        if (normalizedSecretSet.has(fullPath)) {
          return false;
        }
      }
      // In Pushikoo's secret protocol, explicit `null` means "clear stored secret"
      if (
        err.name === "type" &&
        err.property &&
        isWriteOnlyPath(err.property)
      ) {
        return false;
      }
      // Suppress noisy meta-schema errors from oneOf/anyOf wrapper itself when child error exists
      if (err.name === "anyOf" || err.name === "oneOf") {
        return false;
      }
      return true;
    });

    return filtered.map((err) => {
      switch (err.name) {
        case "required":
          return { ...err, message: t("schemaForm.errorRequired") };
        case "minLength":
          return {
            ...err,
            message: t("schemaForm.errorMinLength", {
              min: err.params?.limit,
            }),
          };
        case "maxLength":
          return {
            ...err,
            message: t("schemaForm.errorMaxLength", {
              max: err.params?.limit,
            }),
          };
        case "minimum":
          return {
            ...err,
            message: t("schemaForm.errorMinimum", {
              min: err.params?.limit,
            }),
          };
        case "maximum":
          return {
            ...err,
            message: t("schemaForm.errorMaximum", {
              max: err.params?.limit,
            }),
          };
        case "type":
          return {
            ...err,
            message: t("schemaForm.errorType", {
              type: err.params?.type,
            }),
          };
        case "pattern":
          return { ...err, message: t("schemaForm.errorPattern") };
        default:
          return err;
      }
    });
  };
}
