import { z } from "zod";
import { A2UIFunctionInvocationError } from "../../errors/functionInvocation.js";
import { cloneJson } from "./json.js";

const Identifier = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;
const ReturnType = z.enum([
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "validationResult",
  "any",
  "void",
]);
const Caller = z.enum(["rendererOnly", "agentOnly", "rendererOrAgent"]);
export const ValidationResultSchema = z
  .object({
    valid: z.boolean(),
    code: z.string().optional(),
    message: z.string().optional(),
    severity: z.enum(["error", "warning", "info"]).optional(),
  })
  .passthrough();

export interface FunctionDefinition {
  readonly name: string;
  readonly args: z.AnyZodObject;
  readonly execute?: (args: never) => unknown;
  readonly returnType: z.infer<typeof ReturnType>;
  readonly allowedCallers?: z.infer<typeof Caller>;
  readonly requiresUserActivation?: boolean;
  readonly description?: string;
}

export const FunctionCallSchema = z
  .object({
    "@call": z.string().regex(Identifier),
    catalogId: z.string().optional(),
    args: z.record(z.unknown()).optional(),
  })
  .strict();

export type FunctionCall = z.infer<typeof FunctionCallSchema>;
export type InvokeFunction = (
  call: FunctionCall,
  resolveArgument: (argument: unknown) => unknown,
) => unknown;

export function validateFunctionDefinition(
  definition: FunctionDefinition,
): void {
  const {
    name,
    args,
    returnType,
    allowedCallers = "rendererOnly",
    requiresUserActivation,
  } = definition;
  const path = `functions.${name}`;
  if (typeof name !== "string" || !Identifier.test(name)) {
    throw new TypeError(`Invalid A2UI catalog identifier at ${path}`);
  }
  if (!(args instanceof z.ZodObject)) {
    throw new TypeError(`Invalid A2UI arguments schema at ${path}.args`);
  }
  if (!ReturnType.safeParse(returnType).success) {
    throw new TypeError(`Invalid A2UI return type at ${path}.returnType`);
  }
  if (!Caller.safeParse(allowedCallers).success) {
    throw new TypeError(`Invalid A2UI caller policy at ${path}.allowedCallers`);
  }
  if (
    requiresUserActivation !== undefined &&
    (typeof requiresUserActivation !== "boolean" ||
      (requiresUserActivation && allowedCallers !== "rendererOnly"))
  ) {
    throw new TypeError(
      `Invalid A2UI activation policy at ${path}.requiresUserActivation`,
    );
  }
  if (
    definition.execute !== undefined &&
    typeof definition.execute !== "function"
  ) {
    throw new TypeError(
      `Invalid A2UI function implementation at ${path}.execute`,
    );
  }
}

export function executeFunction(
  definition: FunctionDefinition,
  call: FunctionCall,
  resolveArgument: (argument: unknown) => unknown,
  userActivated: boolean,
): unknown {
  const { name, execute, returnType, allowedCallers, requiresUserActivation } =
    definition;
  if (
    allowedCallers === "agentOnly" ||
    (requiresUserActivation === true && !userActivated)
  ) {
    throw new A2UIFunctionInvocationError(
      name,
      "A2UI function is not allowed in this context",
    );
  }
  if (execute === undefined) {
    throw new A2UIFunctionInvocationError(
      name,
      "A2UI function has no local implementation",
    );
  }

  const args = Object.fromEntries(
    Object.entries(call.args ?? {}).map(([key, value]) => [
      key,
      resolveArgument(value),
    ]),
  );
  try {
    const parsedArgs = definition.args.parse(args) as never;
    const result = execute(parsedArgs);
    if (result instanceof Promise) {
      // The synchronous error below represents this unsupported result.
      void result.catch(() => undefined);
      throw new TypeError("A2UI local functions must return synchronously");
    }
    if (!matchesReturnType(result, returnType)) {
      throw new TypeError(`Expected an A2UI ${returnType} result`);
    }
    return returnType === "void" ? undefined : cloneJson(result);
  } catch (cause) {
    throw new A2UIFunctionInvocationError(
      name,
      "A2UI local function evaluation failed",
      cause,
    );
  }
}

function matchesReturnType(
  value: unknown,
  kind: FunctionDefinition["returnType"],
): boolean {
  switch (kind) {
    case "any":
      return true;
    case "void":
      return value === undefined;
    case "array":
      return Array.isArray(value);
    case "object":
      return (
        typeof value === "object" && value !== null && !Array.isArray(value)
      );
    case "validationResult":
      return ValidationResultSchema.safeParse(value).success;
    default:
      return typeof value === kind;
  }
}
