import type { JsonSchema } from "@/api/types";
import { formatSecretPath } from "@/lib/secretPath";
import { deepClone, isPlainObject } from "@/lib/utils";

/**
 * Resolves a local JSON pointer `$ref` (e.g. `#/$defs/Bot`).
 */
export function resolveSchemaRef(
  schema: JsonSchema,
  root: JsonSchema,
  seen = new Set<string>(),
): JsonSchema {
  if (!schema.$ref) return schema;
  if (seen.has(schema.$ref)) return schema;
  seen.add(schema.$ref);
  const parts = schema.$ref.replace(/^#\//, "").split("/");
  let current: unknown = root;
  for (const part of parts) {
    if (isPlainObject(current) && part in current) {
      current = current[part];
    } else {
      return schema;
    }
  }
  if (!isPlainObject(current)) return schema;
  const resolved = resolveSchemaRef(current as JsonSchema, root, seen);
  const { $ref: _ignored, ...rest } = schema;
  return { ...resolved, ...rest };
}

/**
 * Strips `writeOnly` string leaves from stored config for read API responses,
 * collecting dot-paths of non-empty secrets in `setSecretPaths`.
 */
export function redactWriteOnlyFields(
  value: unknown,
  schema: JsonSchema,
  root: JsonSchema = schema,
  prefix: (string | number)[] = [],
  setSecretPaths: string[] = [],
): { data: unknown; setSecretPaths: string[] } {
  const resolved = resolveSchemaRef(schema, root);

  if (resolved.writeOnly) {
    if (typeof value === "string" && value.length > 0 && prefix.length > 0) {
      setSecretPaths.push(formatSecretPath(prefix));
    }
    return { data: undefined, setSecretPaths };
  }

  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    const props = resolved.properties ?? {};
    const addl =
      resolved.additionalProperties &&
      isPlainObject(resolved.additionalProperties)
        ? (resolved.additionalProperties as JsonSchema)
        : undefined;

    for (const [k, v] of Object.entries(value)) {
      const childPath = [...prefix, k];
      const childSchema = props[k] ?? addl;
      if (childSchema) {
        const res = redactWriteOnlyFields(
          v,
          childSchema,
          root,
          childPath,
          setSecretPaths,
        );
        if (res.data !== undefined) {
          out[k] = res.data;
        }
      } else {
        out[k] = deepClone(v);
      }
    }
    return { data: out, setSecretPaths };
  }

  if (Array.isArray(value) && resolved.items) {
    const items = value.map((item, idx) => {
      const childPath = [...prefix, idx];
      return redactWriteOnlyFields(
        item,
        resolved.items!,
        root,
        childPath,
        setSecretPaths,
      ).data;
    });
    return { data: items, setSecretPaths };
  }

  return { data: deepClone(value), setSecretPaths };
}

/**
 * Merges incoming save payload with stored config according to the backend secret-merge rules:
 * - writeOnly field omitted => keep old value
 * - writeOnly field explicitly `null` => clear value
 * - writeOnly field string value => overwrite value
 * - dictionary entry removed => its nested secrets are removed too
 */
export function mergeWriteOnlyFields(
  stored: unknown,
  incoming: unknown,
  schema: JsonSchema,
  root: JsonSchema = schema,
): unknown {
  const resolved = resolveSchemaRef(schema, root);

  if (resolved.writeOnly) {
    if (incoming === undefined) return stored; // keep
    if (incoming === null) return ""; // clear
    return incoming; // overwrite
  }

  // Handle discriminated union (anyOf / oneOf)
  const variants = resolved.anyOf ?? resolved.oneOf;
  if (variants && isPlainObject(incoming)) {
    const matched = variants.find((variant) => {
      const rv = resolveSchemaRef(variant, root);
      if (!rv.properties) return false;
      const constEntry = Object.entries(rv.properties).find(
        ([, prop]) => prop.const !== undefined,
      );
      if (!constEntry) return false;
      const [key, prop] = constEntry;
      return incoming[key] === prop.const;
    });
    if (matched) {
      return mergeWriteOnlyFields(stored, incoming, matched, root);
    }
  }

  if (isPlainObject(incoming)) {
    const prev = isPlainObject(stored) ? stored : {};
    const out: Record<string, unknown> = {};
    const props = resolved.properties ?? {};
    const addl =
      resolved.additionalProperties &&
      isPlainObject(resolved.additionalProperties)
        ? (resolved.additionalProperties as JsonSchema)
        : undefined;

    // Known properties: preserve omitted writeOnly fields from prev
    for (const [key, propSchema] of Object.entries(props)) {
      const rProp = resolveSchemaRef(propSchema, root);
      if (key in incoming) {
        out[key] = mergeWriteOnlyFields(prev[key], incoming[key], rProp, root);
      } else if (rProp.writeOnly && prev[key] !== undefined) {
        out[key] = prev[key];
      } else if (rProp.type === "object" && prev[key] !== undefined) {
        out[key] = mergeWriteOnlyFields(prev[key], {}, rProp, root);
      }
    }

    // Dynamic dictionary entries: only keep keys present in incoming (deleting an entry deletes its secrets)
    for (const [key, val] of Object.entries(incoming)) {
      if (key in props) continue;
      if (addl) {
        out[key] = mergeWriteOnlyFields(prev[key], val, addl, root);
      } else {
        out[key] = deepClone(val);
      }
    }

    return out;
  }

  return deepClone(incoming);
}

/**
 * Lightweight schema validation used by the mock host to flag `needs_config_fix`.
 */
export function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  root: JsonSchema = schema,
  path = "",
): string[] {
  const resolved = resolveSchemaRef(schema, root);
  const errors: string[] = [];

  if (resolved.anyOf || resolved.oneOf) {
    const variants = (resolved.anyOf ?? resolved.oneOf)!;
    const valid = variants.some(
      (variant) =>
        validateAgainstSchema(value, variant, root, path).length === 0,
    );
    if (!valid) {
      errors.push(`${path || "root"}: does not match any allowed schema variant`);
    }
    return errors;
  }

  if (resolved.const !== undefined && value !== resolved.const) {
    errors.push(`${path || "root"}: must equal "${String(resolved.const)}"`);
    return errors;
  }

  const types = Array.isArray(resolved.type)
    ? resolved.type
    : resolved.type
      ? [resolved.type]
      : [];

  if (value === null) {
    if (types.length && !types.includes("null")) {
      errors.push(`${path || "root"}: cannot be null`);
    }
    return errors;
  }

  if (types.includes("object") || resolved.properties) {
    if (!isPlainObject(value)) {
      errors.push(`${path || "root"}: must be an object`);
      return errors;
    }
    for (const reqKey of resolved.required ?? []) {
      const child = value[reqKey];
      if (child === undefined || child === null || child === "") {
        errors.push(`${path ? `${path}.${reqKey}` : reqKey}: required field is missing`);
      }
    }
    for (const [k, propSchema] of Object.entries(resolved.properties ?? {})) {
      if (k in value && value[k] !== undefined) {
        errors.push(
          ...validateAgainstSchema(
            value[k],
            propSchema,
            root,
            path ? `${path}.${k}` : k,
          ),
        );
      }
    }
    if (
      resolved.additionalProperties &&
      isPlainObject(resolved.additionalProperties)
    ) {
      const reserved = new Set(Object.keys(resolved.properties ?? {}));
      for (const [k, v] of Object.entries(value)) {
        if (reserved.has(k)) continue;
        errors.push(
          ...validateAgainstSchema(
            v,
            resolved.additionalProperties as JsonSchema,
            root,
            path ? `${path}.${k}` : k,
          ),
        );
      }
    }
  }

  if (types.includes("string") && !types.includes("object")) {
    if (typeof value !== "string") {
      errors.push(`${path || "root"}: must be a string`);
    } else {
      if (resolved.minLength && value.length < resolved.minLength) {
        errors.push(
          `${path || "root"}: minimum length is ${resolved.minLength}`,
        );
      }
      if (resolved.pattern) {
        try {
          if (!new RegExp(resolved.pattern).test(value)) {
            errors.push(`${path || "root"}: does not match pattern ${resolved.pattern}`);
          }
        } catch {
          // ignore invalid regex
        }
      }
      if (resolved.enum && !resolved.enum.includes(value)) {
        errors.push(`${path || "root"}: must be one of ${resolved.enum.join(", ")}`);
      }
    }
  }

  if (types.includes("integer") || types.includes("number")) {
    if (typeof value !== "number" || Number.isNaN(value)) {
      errors.push(`${path || "root"}: must be a number`);
    } else {
      if (resolved.minimum !== undefined && value < resolved.minimum) {
        errors.push(`${path || "root"}: must be >= ${resolved.minimum}`);
      }
      if (resolved.maximum !== undefined && value > resolved.maximum) {
        errors.push(`${path || "root"}: must be <= ${resolved.maximum}`);
      }
    }
  }

  return errors;
}
