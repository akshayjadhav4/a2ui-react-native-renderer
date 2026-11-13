import { z } from "zod";
import type { A2UIPropBindingRules } from "../../rendering/resolveProps.js";
import {
  matchesA2UIDynamicKind,
  type A2UISchemaBehavior,
} from "../../catalog/schemaBehavior.js";
import { markA2UISchema } from "../schemaMarker.js";
import { readDataPointer, resolveBindingPath } from "../dataPointer.js";
import { A2UIFunctionInvocationError } from "../../errors/functionInvocation.js";

const DataBindingSchema = z.object({ "@path": z.string() }).strict();
const IndexCallSchema = z
  .object({
    "@call": z.literal("@index"),
    catalogId: z.string().optional(),
    args: z.object({ offset: z.unknown().optional() }).strict().optional(),
  })
  .strict();

export const DynamicNumberSchema = markA2UISchema(
  z
    .union([z.number().finite(), DataBindingSchema, IndexCallSchema])
    .describe("A2UI:DynamicNumber"),
  "DynamicNumber",
  "1.0",
);

export const DynamicStringSchema = markA2UISchema(
  z.union([z.string(), DataBindingSchema]).describe("A2UI:DynamicString"),
  "DynamicString",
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
  visitDynamicValue(value, undefined);
}

export function resolveExpression(
  value: unknown,
  dataModel: unknown,
  scopePath: string,
  collectionIndex?: number,
): unknown {
  return visitDynamicValue(
    value,
    (path) => readDataPointer(dataModel, resolveBindingPath(scopePath, path)),
    collectionIndex,
  );
}

export const bindingRules: A2UIPropBindingRules = {
  readBindingPath: readBindingPath,
  resolveDynamicValue(
    value: unknown,
    behavior: Extract<A2UISchemaBehavior, { type: "DYNAMIC" }>,
    dataModel: unknown,
    scopePath: string,
    collectionIndex?: number,
  ): unknown {
    const resolved = resolveExpression(
      value,
      dataModel,
      scopePath,
      collectionIndex,
    );
    if (resolved !== undefined && !matchesA2UIDynamicKind(resolved, behavior)) {
      throw new TypeError(`A2UI bound value has invalid ${behavior.kind} type`);
    }
    return resolved;
  },
};

function visitDynamicValue(
  value: unknown,
  read: ((path: string) => unknown) | undefined,
  collectionIndex?: number,
): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(
      value.map((item) => visitDynamicValue(item, read, collectionIndex)),
    );
  }
  if (!isRecord(value)) return value;
  if (Object.hasOwn(value, "@path")) {
    const path = DataBindingSchema.parse(value)["@path"];
    if (read !== undefined) return read(path);
    readDataPointer(undefined, resolveBindingPath("/", path));
    return undefined;
  }
  if (Object.hasOwn(value, "@call") && value["@call"] === "@index") {
    return resolveIndex(value, read, collectionIndex);
  }

  const entries = Object.entries(value).map(([key, nested]) => [
    decodeLiteralKey(key),
    visitDynamicValue(nested, read, collectionIndex),
  ]);
  return Object.freeze(Object.fromEntries(entries));
}

function resolveIndex(
  value: unknown,
  read: ((path: string) => unknown) | undefined,
  collectionIndex: number | undefined,
): number | undefined {
  const { args } = IndexCallSchema.parse(value);
  let offset: unknown = 0;
  if (args?.offset !== undefined) {
    const expression = DynamicNumberSchema.parse(args.offset);
    offset = visitDynamicValue(expression, read, collectionIndex);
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
