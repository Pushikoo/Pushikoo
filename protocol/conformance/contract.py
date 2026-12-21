"""Resolve only the two bundled OpenAPI documents. Never fetch a remote schema."""

from pathlib import Path

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError
from referencing import Registry, Resource
from referencing.exceptions import Unresolvable
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[1]
DOCS = {
    key: yaml.safe_load((ROOT / f"{key}-api.yaml").read_text(encoding="utf8"))
    for key in ("plugin", "host")
}
BASE = "https://protocol.invalid/"
REGISTRY = Registry().with_resources(
    (
        BASE + key + "-api.yaml",
        Resource.from_contents(doc, default_specification=DRAFT202012),
    )
    for key, doc in DOCS.items()
)


class Violation(ValueError):
    """Safe diagnostics; do not include the offending value (it may be a secret)."""


def validate(schema, value, where, registry=None):
    validator = Draft202012Validator(
        schema, registry=registry or Registry(), format_checker=FormatChecker()
    )
    try:
        error = next(validator.iter_errors(value), None)
    except (Unresolvable, RecursionError, ValueError, TypeError):
        raise Violation(f"{where}: invalid or unresolved schema") from None
    if error:
        raise Violation(f"{where}: {error.json_path} failed {error.validator}")


def check(api, path, value, status=None, media="application/json"):
    """Validate the actual operation's request or response, including external $refs."""
    doc = DOCS[api]
    item = doc["paths"][path]
    method = "get" if "get" in item else "post"
    op = item[method]
    if status is None:
        body = op["requestBody"]
    else:
        responses = op["responses"]
        key = str(status)
        if key not in responses:
            if not 400 <= status <= 599:
                raise Violation(f"{path}: unexpected HTTP {status}")
            key = "default"
        body = responses[key]
    if "$ref" in body:
        _, kind, name = body["$ref"].removeprefix("#/").split("/")
        body = doc["components"][kind][name]
    schema = body["content"][media]["schema"]
    # Supply the document base even for an inline schema with relative refs.
    anchored = {
        "$id": BASE + api + "-api.yaml",
        "allOf": [schema],
        "components": doc["components"],
    }
    validate(anchored, value, f"{path} {status or 'request'}", REGISTRY)


def check_manifest(manifest):
    check("plugin", "/manifest", manifest, 200)
    for key in ("config_schema", "instance_config_schema"):
        schema = manifest[key]
        try:
            Draft202012Validator.check_schema(schema)
        except SchemaError:
            raise Violation(f"Invalid JSON Schema: {key}") from None
        if schema.get("type", "object") != "object":
            raise Violation(f"{key}: expected an object schema")
        check_secrets(schema)


def check_secrets(schema):
    if not isinstance(schema, dict):
        return
    if schema.get("writeOnly"):
        types = schema.get("type", [])
        if isinstance(types, str):
            types = [types]
        for branch in schema.get("anyOf", []):
            if isinstance(branch, dict):
                types = [*types, branch.get("type")]
        if "string" not in types or any(t not in ("string", "null") for t in types):
            raise Violation("writeOnly requires a string credential")
    for key in ("properties", "patternProperties", "$defs", "dependentSchemas"):
        for child in schema.get(key, {}).values():
            check_secrets(child)
    for key in ("additionalProperties", "items", "if", "then", "else", "not"):
        check_secrets(schema.get(key))
    for key in ("anyOf", "oneOf", "allOf", "prefixItems"):
        for child in schema.get(key, []):
            check_secrets(child)
