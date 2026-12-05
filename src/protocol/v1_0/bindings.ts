import { z } from "zod/v4";
import type { A2UIPropBindingRules } from "../../rendering/resolveProps.js";
import {
  matchesA2UIDynamicKind,
  type A2UISchemaBehavior,
} from "../../catalog/schemaBehavior.js";
import { markA2UISchema } from "../schemaMarker.js";
import { readDataPointer, resolveBindingPath } from "../dataPointer.js";
import { coerceDynamicBoolean } from "./boolean.js";
import {
  A2UIAgentFunctionError,
  A2UIFunctionInvocationError,
} from "../../errors/functionInvocation.js";
import {
  FunctionCallSchema,
  type InvokeFunction,
  type ResolveFunctionArgument,
} from "./functions.js";

const MAX_FUNCTION_DEPTH = 32;

export const DataBindingSchema = markA2UISchema(
  z.object({ "@path": z.string() }).strict().describe("A2UI:DataBinding"),
  "DataBinding",
  "1.0",
);
const IndexCallSchema = z
  .object({
    "@call": z.literal("@index"),
    catalogId: z.string().optional(),
    args: z.object({ offset: z.unknown().optional() }).strict().optional(),
  })
  .strict();

export const CallSchema = z.union([IndexCallSchema, FunctionCallSchema]);

export const DynamicNumberSchema = markA2UISchema(
  z
    .union([z.number(), DataBindingSchema, CallSchema])
    .describe("A2UI:DynamicNumber"),
  "DynamicNumber",
  "1.0",
);

export const DynamicStringSchema = markA2UISchema(
  z
    .union([z.string(), DataBindingSchema, FunctionCallSchema])
    .describe("A2UI:DynamicString"),
  "DynamicString",
  "1.0",
);

export const DynamicBooleanSchema = markA2UISchema(
  z
    .union([z.boolean(), DataBindingSchema, FunctionCallSchema])
    .describe("A2UI:DynamicBoolean"),
  "DynamicBoolean",
  "1.0",
);

export const DynamicStringListSchema = markA2UISchema(
  z
    .union([z.array(z.string()), DataBindingSchema, FunctionCallSchema])
    .describe("A2UI:DynamicStringList"),
  "DynamicStringList",
  "1.0",
);

export const DynamicValueSchema = markA2UISchema(
  z.unknown().describe("A2UI:DynamicValue"),
  "DynamicValue",
  "1.0",
);

export function readBindingPath(value: unknown): string | undefined {
  if (!isRecord(value) || !Object.hasOwn(value, "@path")) return undefined;
  const parsed = DataBindingSchema.safeParse(value);
  return parsed.success ? parsed.data["@path"] : undefined;
}

export function validateDynamicValue(value: unknown): void {
  visitDynamicValue(value, {}, 0);
}

interface ExpressionContext {
  readonly read?: (path: string) => unknown;
  readonly scopePath?: string;
  readonly collectionIndex?: number | undefined;
  readonly invoke?: InvokeFunction | undefined;
}

export function resolveExpression(
  value: unknown,
  dataModel: unknown,
  scopePath: string,
  collectionIndex?: number,
  invoke?: InvokeFunction,
): unknown {
  return visitDynamicValue(
    value,
    {
      read: (path) => readDataPointer(dataModel, path),
      scopePath,
      collectionIndex,
      invoke,
    },
    0,
  );
}

export function createBindingRules(
  createInvoker: (scopePath: string) => InvokeFunction,
): A2UIPropBindingRules {
  return {
    schemaProtocol: "1.0",
    readBindingPath,
    resolveDynamicValue(
      value: unknown,
      behavior: Extract<A2UISchemaBehavior, { type: "DYNAMIC" }>,
      dataModel: unknown,
      scopePath: string,
      collectionIndex?: number,
    ): unknown {
      let resolved: unknown;
      try {
        resolved = resolveExpression(
          value,
          dataModel,
          scopePath,
          collectionIndex,
          createInvoker(scopePath),
        );
      } catch (cause) {
        if (cause instanceof A2UIAgentFunctionError) return null;
        throw cause;
      }
      if (behavior.kind === "boolean")
        resolved = coerceDynamicBoolean(resolved);
      if (
        resolved !== undefined &&
        !matchesA2UIDynamicKind(resolved, behavior)
      ) {
        throw new TypeError(
          `A2UI bound value has invalid ${behavior.kind} type`,
        );
      }
      return resolved;
    },
  };
}

function visitDynamicValue(
  value: unknown,
  context: ExpressionContext,
  depth: number,
): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(
      value.map((item) => visitDynamicValue(item, context, depth)),
    );
  }
  if (!isRecord(value)) return value;
  if (Object.hasOwn(value, "@path")) {
    const path = DataBindingSchema.parse(value)["@path"];
    const pointer = resolveBindingPath(context.scopePath ?? "/", path);
    return context.read === undefined
      ? readDataPointer(undefined, pointer)
      : context.read(pointer);
  }
  if (Object.hasOwn(value, "@call")) {
    const name =
      typeof value["@call"] === "string" ? value["@call"] : "unknown";
    if (depth >= MAX_FUNCTION_DEPTH) {
      throw new A2UIFunctionInvocationError(
        name,
        "A2UI function call depth exceeded",
      );
    }
    const resolve: ResolveFunctionArgument = (argument, onRead) => {
      const read = context.read;
      return visitDynamicValue(
        argument,
        read === undefined || onRead === undefined
          ? context
          : {
              ...context,
              read(path) {
                const result = read(path);
                onRead(path, result);
                return result;
              },
            },
        depth + 1,
      );
    };
    if (name === "@index") return resolveIndex(value, context, resolve);
    const call = FunctionCallSchema.parse(value);
    if (context.read === undefined) {
      for (const argument of Object.values(call.args ?? {})) resolve(argument);
      return undefined;
    }
    if (context.invoke === undefined) {
      throw new A2UIFunctionInvocationError(
        name,
        "A2UI function context is unavailable",
      );
    }
    return context.invoke(call, resolve);
  }

  const entries = Object.entries(value).map(([key, nested]) => [
    decodeLiteralKey(key),
    visitDynamicValue(nested, context, depth),
  ]);
  return Object.freeze(Object.fromEntries(entries));
}

function resolveIndex(
  value: unknown,
  { read, collectionIndex }: ExpressionContext,
  resolve: (argument: unknown) => unknown,
): number | undefined {
  const { args } = IndexCallSchema.parse(value);
  let offset: unknown = 0;
  if (args?.offset !== undefined) {
    const expression = DynamicNumberSchema.parse(args.offset);
    offset = resolve(expression);
  }

  if (read === undefined) return undefined;
  if (collectionIndex === undefined) {
    throw new A2UIFunctionInvocationError(
      "@index",
      "A2UI @index requires a collection scope",
    );
  }
  if (typeof offset !== "number" || !Number.isFinite(offset)) {
    throw new A2UIFunctionInvocationError(
      "@index",
      "A2UI @index offset must resolve to a finite number",
    );
  }
  return collectionIndex + offset;
}

function decodeLiteralKey(key: string): string {
  if (key.startsWith("@@")) return key.slice(1);
  if (key.startsWith("@")) {
    throw new TypeError(`Unsupported A2UI 1.0 dynamic key "${key}"`);
  }
  return key;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
