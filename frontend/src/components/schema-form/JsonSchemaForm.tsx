import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import Form, { type IChangeEvent } from "@rjsf/core";
import validator from "@rjsf/validator-ajv8";
import type { RJSFSchema } from "@rjsf/utils";
import type { JsonSchema } from "@/api/types";
import { schemaFormFields } from "./fields";
import {
  buildUiSchema,
  createErrorTransformer,
  localizeSchema,
  prepareSchemaForRjsf,
  stripUndefinedKeys,
  type SchemaFormContext,
} from "./schemaHelpers";
import { schemaFormTemplates } from "./templates";
import { schemaFormWidgets } from "./widgets";

export type { SecretAction } from "./fields";

export interface JsonSchemaFormProps {
  schema: JsonSchema;
  value: unknown;
  onChange: (next: unknown) => void;
  setSecretPaths: string[];
  /** Optional callback triggered whenever validation error count changes */
  onErrorCountChange?: (count: number) => void;
  disabled?: boolean;
  readonly?: boolean;
}

/**
 * Mature JSON Schema form renderer powered by `@rjsf/core` + `@rjsf/validator-ajv8`
 * with custom Base UI / shadcn templates and strict Pushikoo `writeOnly` secret semantics:
 * - Omitted (`undefined`) => Keep existing secret
 * - Explicit `null` => Clear existing secret
 * - String value => Overwrite existing secret
 */
export function JsonSchemaForm({
  schema,
  value,
  onChange,
  setSecretPaths,
  onErrorCountChange,
  disabled = false,
  readonly = false,
}: JsonSchemaFormProps) {
  const { t, i18n } = useTranslation();

  // Localize BEFORE prepareSchemaForRjsf so outer `$ref` overrides win over inner definitions
  const localizedSchema = useMemo(
    () => localizeSchema(schema as unknown as RJSFSchema, i18n.language),
    [schema, i18n.language],
  );

  const rjsfSchema = useMemo(
    () => prepareSchemaForRjsf(localizedSchema),
    [localizedSchema],
  );

  const uiSchema = useMemo(
    () => buildUiSchema(rjsfSchema, rjsfSchema),
    [rjsfSchema],
  );

  const formContext = useMemo<SchemaFormContext>(
    () => ({
      setSecretPaths,
      rootSchema: rjsfSchema,
      t,
      readOnly: readonly,
    }),
    [setSecretPaths, rjsfSchema, t, readonly],
  );

  const transformErrors = useMemo(
    () => createErrorTransformer(t, setSecretPaths, rjsfSchema),
    [t, setSecretPaths, rjsfSchema],
  );

  const handleChange = (event: IChangeEvent<unknown, RJSFSchema, SchemaFormContext>) => {
    onChange(stripUndefinedKeys(event.formData));
    onErrorCountChange?.(event.errors.length);
  };

  return (
    <Form<unknown, RJSFSchema, SchemaFormContext>
      tagName="div"
      schema={rjsfSchema}
      uiSchema={uiSchema}
      formData={value}
      validator={validator}
      formContext={formContext}
      templates={schemaFormTemplates}
      widgets={schemaFormWidgets}
      fields={schemaFormFields}
      transformErrors={transformErrors}
      onChange={handleChange}
      noHtml5Validate
      liveValidate
      showErrorList={false}
      disabled={disabled}
      readonly={readonly}
      experimental_defaultFormStateBehavior={{
        emptyObjectFields: "skipEmptyDefaults",
        arrayMinItems: { populate: "requiredOnly" },
      }}
    >
      {/* Dialog footer owns submit/cancel controls */}
      <></>
    </Form>
  );
}
