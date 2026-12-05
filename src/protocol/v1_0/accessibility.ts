import { z } from "zod/v4";
import type { A2UIAccessibility } from "../../catalog/types.js";
import {
  CallSchema,
  DataBindingSchema,
  DynamicStringSchema,
  validateDynamicValue,
} from "./bindings.js";
import { cloneJson } from "./json.js";
import { coerceDynamicBoolean } from "./boolean.js";
import { A2UIPendingFunctionCall } from "../../errors/functionInvocation.js";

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
  onPending: (start: () => Promise<void>) => void,
): A2UIAccessibility {
  function evaluate(expression: unknown): unknown {
    if (expression === undefined) return undefined;
    try {
      return resolve(expression);
    } catch (cause) {
      if (cause instanceof A2UIPendingFunctionCall) onPending(cause.start);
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
    hidden: coerceDynamicBoolean(evaluate(attributes.hidden)),
  });
}
