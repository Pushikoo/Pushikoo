"""No document may cross the management boundary before a schema is known."""

import re
from copy import deepcopy

from fastapi import HTTPException
from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError
from referencing import Registry
from referencing.exceptions import Unresolvable

from .schemas import ErrorOut, SecretAwareConfig


def require_manifest(plugin):
    if plugin is None:
        raise HTTPException(404, "Plugin not found")
    if plugin.manifest is None:
        raise HTTPException(
            409, ErrorOut(code="plugin_not_registered", message="Plugin has not registered yet")
        )
    return plugin.manifest


def resolve(root, node):
    ref = node.get("$ref")
    if not ref:
        return node
    if not ref.startswith("#/"):
        raise ValueError("Only local schema references supported")
    result = root
    for part in ref[2:].split("/"):
        result = result[part.replace("~1", "/").replace("~0", "~")]
    return {**result, **{k: v for k, v in node.items() if k != "$ref"}}


def check_schema(root):
    def visit(s):
        if not isinstance(s, dict):
            return
        resolved = resolve(root, s)
        if resolved.get("writeOnly"):
            types = resolved.get("type", [])
            if isinstance(types, str):
                types = [types]
            types = types + [
                b.get("type") for b in resolved.get("anyOf", []) if isinstance(b, dict)
            ]
            if "string" not in types or set(types) - {"string", "null"}:
                raise ValueError("writeOnly")
        for key in ("properties", "$defs", "definitions", "patternProperties", "dependentSchemas"):
            for child in s.get(key, {}).values():
                visit(child)
        for key in ("additionalProperties", "items", "if", "then", "else", "not"):
            visit(s.get(key))
        for key in ("oneOf", "anyOf", "allOf", "prefixItems"):
            for child in s.get(key, []):
                visit(child)

    try:
        Draft202012Validator.check_schema(root)
        if root.get("type", "object") != "object":
            raise ValueError
        visit(root)
    except (SchemaError, KeyError, ValueError, TypeError, RecursionError):
        raise HTTPException(422, "Invalid configuration schema") from None


def secret_paths(value, root):
    # Conservative union across variants: even an invalid migrated config must not leak.
    paths = set()

    def visit(v, s, p, depth=0):
        if not isinstance(s, dict):
            return
        if depth > 100:
            raise HTTPException(422, "Schema too deeply nested")
        s = resolve(root, s)
        if s.get("writeOnly"):
            paths.add(p)
            return
        for key in ("oneOf", "anyOf", "allOf"):
            for child in s.get(key, []):
                visit(v, child, p, depth + 1)
        for key in ("then", "else"):
            visit(v, s.get(key), p, depth + 1)
        if isinstance(v, dict):
            for k, x in v.items():
                visit(
                    x,
                    s.get("properties", {}).get(k, s.get("additionalProperties")),
                    (*p, k),
                    depth + 1,
                )
                for pattern, child in s.get("patternProperties", {}).items():
                    if re.search(pattern, k):
                        visit(x, child, (*p, k), depth + 1)
        if isinstance(v, list):
            for i, x in enumerate(v):
                visit(x, s.get("items"), (*p, i), depth + 1)

    visit(value, root, ())
    return paths


def path_name(path):
    return ".".join(str(k).replace("\\", "\\\\").replace(".", "\\.") for k in path)


def pointers(row, schema):
    paths = secret_paths(row.config, schema)

    # Retain paths known to a previous manifest even when renamed or removed.
    def prior(value, path):
        if path and path_name(path) in (row.secret_paths or []):
            paths.add(path)
        elif isinstance(value, (dict, list)):
            for k, x in value.items() if isinstance(value, dict) else enumerate(value):
                prior(x, (*path, k))

    prior(row.config, ())
    return paths


def mask(row, schema, *, target_version=None):
    # Old, possibly imported keys are not classifiable under the new schema.
    # Do not expose the previous document while migration/repair is outstanding.
    if target_version is not None and row.config_version < target_version:
        return SecretAwareConfig(
            data={},
            schema_errors=row.config_errors or [],
            config_version=row.config_version,
            migration_pending=row.migration_pending,
        )
    data = deepcopy(row.config)
    populated = []
    for p in sorted(pointers(row, schema), key=len, reverse=True):
        if not p:
            continue
        parent = data
        for k in p[:-1]:
            parent = parent[k]
        if parent[p[-1]]:
            populated.append(path_name(p))
        if isinstance(parent, list):
            parent[p[-1]] = None
        else:
            parent.pop(p[-1], None)
    return SecretAwareConfig(
        data=data,
        set_secret_paths=sorted(populated),
        schema_errors=row.config_errors or [],
        config_version=row.config_version,
        migration_pending=row.migration_pending,
    )


def document_errors(config, schema):
    try:
        errors = list(
            Draft202012Validator(
                schema, registry=Registry(), format_checker=FormatChecker()
            ).iter_errors(config)
        )
    except (Unresolvable, RecursionError):
        raise HTTPException(422, "Invalid schema reference") from None
    return [f"{e.json_path}: {e.validator}" for e in errors]


def validate_config(row, schema):
    row.config_errors = document_errors(row.config, schema)
    row.needs_config_fix = bool(row.config_errors)
    row.secret_paths = mask(row, schema).set_secret_paths


def declared(root, schema, key):
    """Find a named field (not a dynamic map entry) across nested object references."""
    if not isinstance(schema, dict):
        return None
    schema = resolve(root, schema)
    return schema.get("properties", {}).get(key)


def save_config(row, schema, incoming, version):
    data = deepcopy(incoming)
    for path in pointers(row, schema):
        if not path:
            continue
        old = row.config
        parent = data
        branch = schema
        for k in path[:-1]:
            old = old[k]
            child = declared(schema, branch, k)
            branch = child or (
                resolve(schema, branch).get("additionalProperties")
                if isinstance(branch, dict)
                else None
            )
            if isinstance(parent, dict) and k not in parent and child and isinstance(old, dict):
                parent[k] = {}
            if isinstance(parent, dict) and k in parent:
                parent = parent[k]
            elif isinstance(parent, list) and isinstance(k, int) and k < len(parent):
                parent = parent[k]
            else:
                break  # removed ancestor, in particular a deleted dictionary entry
        else:
            key = path[-1]
            if isinstance(parent, dict) and key not in parent:
                parent[key] = old[key]
    for path in secret_paths(data, schema):
        if not path:
            continue
        parent = data
        for k in path[:-1]:
            parent = parent[k]
        if isinstance(parent, dict) and parent.get(path[-1]) is None:
            parent.pop(path[-1], None)
    row.config = data
    row.config_version = version
    row.migration_pending = False
    validate_config(row, schema)
    if row.config_errors:
        raise HTTPException(422, "; ".join(row.config_errors))
    return mask(row, schema)
