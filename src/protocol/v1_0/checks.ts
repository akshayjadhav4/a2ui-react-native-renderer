import { z } from "zod/v4";
import type {
  A2UICheckResult,
  A2UIValidationState,
} from "../../catalog/types.js";
import { CallSchema, DataBindingSchema } from "./bindings.js";
import { ValidationResultSchema } from "./functions.js";
import {
  A2UIPendingFunctionCall,
  isA2UIFunctionInvocationError,
} from "../../errors/functionInvocation.js";

export interface CheckableComponent {
  readonly checkable?: boolean;
}

export const ChecksSchema = z.array(
  z
    .object({
      condition: z.union([DataBindingSchema, CallSchema]),
      message: z.string().optional(),
    })
    .strict(),
);

export type CheckRule = z.infer<typeof ChecksSchema>[number];

export function resolveChecks(
  checks: readonly CheckRule[],
  resolve: (condition: CheckRule["condition"]) => unknown,
  onPending: (start: A2UIPendingFunctionCall["start"]) => void,
): A2UIValidationState {
  const pending: A2UIPendingFunctionCall["start"][] = [];
  const results = Object.freeze(
    checks.map((check) =>
      Object.freeze(
        evaluateCheck(check, resolve, (start) => {
          pending.push(start);
        }),
      ),
    ),
  );
  for (const start of pending) onPending(start);
  return Object.freeze({
    isValid: results.every(
      (result) => result.valid || result.severity !== "error",
    ),
    ...(pending.length > 0 ? { isPending: true } : {}),
    results,
  });
}

function evaluateCheck(
  { condition, message }: CheckRule,
  resolve: (condition: CheckRule["condition"]) => unknown,
  onPending: (start: A2UIPendingFunctionCall["start"]) => void,
): A2UICheckResult {
  try {
    const value = resolve(condition);
    if (typeof value === "boolean") {
      return value
        ? { valid: true }
        : {
            valid: false,
            severity: "error",
            ...(message === undefined ? {} : { message }),
          };
    }
    const result = ValidationResultSchema.parse(value);
    const displayMessage =
      result.message ?? (result.valid ? undefined : message);
    return {
      valid: result.valid,
      ...(result.code === undefined ? {} : { code: result.code }),
      ...(displayMessage === undefined ? {} : { message: displayMessage }),
      ...(!result.valid || result.severity !== undefined
        ? { severity: result.severity ?? "error" }
        : {}),
    };
  } catch (cause) {
    if (cause instanceof A2UIPendingFunctionCall) {
      onPending(cause.start);
      return { valid: false, severity: "error" };
    }
    const fallback = isA2UIFunctionInvocationError(cause)
      ? cause.message
      : "A2UI check did not resolve to a boolean or validation result";
    return { valid: false, message: message ?? fallback, severity: "error" };
  }
}
