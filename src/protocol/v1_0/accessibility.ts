import { z } from "zod/v4";
import type { A2UIAccessibility } from "../../catalog/types.js";
import {
  CallSchema,
  DataBindingSchema,
  DynamicStringSchema,
  validateDynamicValue,
} from "./bindings.js";
import { cloneJson } from "./json.js";

export const AccessibilitySchema = z
  .object({
    label: DynamicStringSchema.optional(),
    description: DynamicStringSchema.optional(),
    live: z.enum(["off", "polite", "assertive"]).optional(),
    hidden: z.union([z.boolean(), DataBindingSchema, CallSchema]).optional(),
  })
  .strict();

export type AccessibilityExpressions = Readonly<
  z.infer<typeof AccessibilitySchema>
>;

export function prepareAccessibility(
  attributes: AccessibilityExpressions,
): AccessibilityExpressions {
  for (const expression of [
    attributes.label,
    attributes.description,
    attributes.hidden,
  ]) {
    validateDynamicValue(expression);
  }
  return cloneJson(attributes, true) as AccessibilityExpressions;
}

export function resolveAccessibility(
  attributes: AccessibilityExpressions,
  resolve: (expression: unknown) => unknown,
): A2UIAccessibility {
  function evaluate(expression: unknown): unknown {
    if (expression === undefined) return undefined;
    try {
      return resolve(expression);
    } catch {
      // Keep the component and its other accessibility attributes available.
      return undefined;
    }
  }

  const label = evaluate(attributes.label);
  const description = evaluate(attributes.description);
  return Object.freeze({
    ...(typeof label === "string" ? { label } : {}),
    ...(typeof description === "string" ? { description } : {}),
    live: attributes.live ?? "off",
    hidden: resolveHidden(evaluate(attributes.hidden)),
  });
}

function resolveHidden(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  if (typeof value === "number") return value !== 0;
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "valid") &&
    "valid" in value &&
    value.valid === true
  );
}
