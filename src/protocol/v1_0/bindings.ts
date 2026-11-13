import { z } from "zod";
import type { A2UIPropBindingRules } from "../../rendering/resolveProps.js";
import {
  matchesA2UIDynamicKind,
  type A2UISchemaBehavior,
} from "../v0_9/behavior.js";
import { readDataPointer, resolveBindingPath } from "../v0_9/bindings.js";
import { A2UIFunctionInvocationError } from "../v0_9/functions.js";

const DataBindingSchema = z.object({ "@path": z.string() }).strict();
const IndexCallSchema = z
  .object({
    "@call": z.literal("@index"),
    catalogId: z.string().optional(),
    args: z.object({ offset: z.unknown().optional() }).strict().optional(),
  })
  .strict();

export const A2UIV1DynamicNumberSchema = z
  .union([z.number().finite(), DataBindingSchema, IndexCallSchema])
  .describe("A2UI:DynamicNumber");

export const A2UIV1DynamicStringSchema = z
  .union([z.string(), DataBindingSchema])
  .describe("A2UI:DynamicString");

export const A2UIV1DynamicValueSchema = z
  .unknown()
  .describe("A2UI:DynamicValue");

export function readV1BindingPath(value: unknown): string | undefined {
  if (!isRecord(value) || !Object.hasOwn(value, "@path")) return undefined;
  const parsed = DataBindingSchema.safeParse(value);
  return parsed.success ? parsed.data["@path"] : undefined;
}

export function validateV1DynamicValue(value: unknown): void {
  visitDynamicValue(value, undefined);
}

export const v1PropBindings: A2UIPropBindingRules = {
  readBindingPath: readV1BindingPath,
  resolveDynamicValue(
    value: unknown,
    behavior: Extract<A2UISchemaBehavior, { type: "DYNAMIC" }>,
    dataModel: unknown,
    scopePath: string,
    collectionIndex?: number,
  ): unknown {
    const resolved = visitDynamicValue(
      value,
      (path) => readDataPointer(dataModel, resolveBindingPath(scopePath, path)),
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
    const expression = A2UIV1DynamicNumberSchema.parse(args.offset);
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
