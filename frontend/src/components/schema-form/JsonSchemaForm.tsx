import { useImperativeHandle, useMemo, useRef, type Ref } from "react";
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

export interface JsonSchemaFormHandle {
  /** Validates the current draft, displays inline errors, focuses first invalid field, and returns error count. */
  validate: () => number;
}

export interface JsonSchemaFormProps {
  ref?: Ref<JsonSchemaFormHandle>;
  schema: JsonSchema;
  value: unknown;
  onChange: (next: unknown) => void;
  setSecretPaths: string[];
  /** Optional callback triggered whenever validation error count changes */
  onErrorCountChange?: (count: number) => void;
  /** Whether to validate on every change (defaults to true). Dialogs pass `hasSubmitted` to validate on first submit then live. */
  liveValidate?: boolean;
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
  ref,
  schema,
  value,
  onChange,
  setSecretPaths,
  onErrorCountChange,
  liveValidate = true,
  disabled = false,
  readonly = false,
}: JsonSchemaFormProps) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const rjsfRef = useRef<Form<unknown, RJSFSchema, SchemaFormContext>>(null);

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

  useImperativeHandle(ref, () => ({
    validate: () => {
      const formInst = rjsfRef.current;
      let count = 0;
      if (formInst) {
        const result = formInst.validate(
          stripUndefinedKeys(value),
          rjsfSchema,
        );
        const transformed = result.errors;
        count = transformed.length;
        // Trigger RJSF's internal error state display via validateForm()
        formInst.validateForm();
      }
      onErrorCountChange?.(count);
      if (count > 0) {
        requestAnimationFrame(() => {
          const invalid = containerRef.current?.querySelector<HTMLElement>(
            '[aria-invalid="true"]',
          );
          if (invalid) {
            invalid.scrollIntoView?.({ behavior: "smooth", block: "center" });
            invalid.focus?.();
          }
        });
      }
      return count;
    },
  }));

  const handleChange = (event: IChangeEvent<unknown, RJSFSchema, SchemaFormContext>) => {
    onChange(stripUndefinedKeys(event.formData));
    onErrorCountChange?.(event.errors.length);
  };

  return (
    <div ref={containerRef}>
      <Form<unknown, RJSFSchema, SchemaFormContext>
        ref={rjsfRef}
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
        liveValidate={liveValidate}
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
    </div>
  );
}
