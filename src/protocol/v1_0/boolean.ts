import {
  inspectA2UISchemaBehavior,
  type A2UISchemaBehavior,
} from "../../catalog/schemaBehavior.js";
import { z } from "zod/v4";
import { isJsonObject } from "./json.js";

/** Coercion applies to resolved DynamicBoolean values, not local setter writes. */
export function coerceDynamicBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  if (typeof value === "number") return value !== 0;
  return (
    isJsonObject(value) && Object.hasOwn(value, "valid") && value.valid === true
  );
}

export function coerceDynamicBooleanValues(
  value: unknown,
  behavior: A2UISchemaBehavior,
): unknown {
  if (behavior.type === "DYNAMIC" && behavior.kind === "boolean") {
    return coerceDynamicBoolean(value);
  }
  if (behavior.type === "ARRAY" && Array.isArray(value)) {
    return value.map((item) =>
      coerceDynamicBooleanValues(item, behavior.element),
    );
  }
  if (behavior.type === "OBJECT" && isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        behavior.shape[key] === undefined
          ? item
          : coerceDynamicBooleanValues(item, behavior.shape[key]),
      ]),
    );
  }
  return value;
}

/** A literal must satisfy the wire schema before resolved values are coerced. */
export function validateDynamicBooleanPayload(
  value: unknown,
  schema: z.ZodType,
): void {
  let current = schema;
  while (
    current instanceof z.ZodOptional ||
    current instanceof z.ZodNullable ||
    current instanceof z.ZodDefault
  ) {
    current = current.unwrap() as z.ZodType;
  }
  const behavior =
    current instanceof z.ZodUnion
      ? inspectA2UISchemaBehavior(current, "1.0")
      : undefined;
  const expression =
    isJsonObject(value) &&
    (Object.hasOwn(value, "@path") || Object.hasOwn(value, "@call"));
  if (behavior?.type === "DYNAMIC" && behavior.kind === "boolean") {
    // Expressions are validated by the resolver. Defer valid literal element
    // parsing to the enclosing schema, whose collection bounds run first.
    if (typeof value !== "boolean" && !expression) schema.parse(value);
  } else if (expression) {
    return;
  } else if (current instanceof z.ZodObject && isJsonObject(value)) {
    const shape: unknown = current.shape;
    for (const [key, child] of Object.entries(
      shape as Readonly<Record<string, z.ZodType>>,
    )) {
      validateDynamicBooleanPayload(value[key], child);
    }
  } else if (current instanceof z.ZodArray && Array.isArray(value)) {
    for (const item of value)
      validateDynamicBooleanPayload(item, current.element as z.ZodType);
  }
}
