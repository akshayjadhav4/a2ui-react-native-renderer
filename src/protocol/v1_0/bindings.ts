import { z } from "zod";
import type { A2UIPropBindingRules } from "../../rendering/resolveProps.js";
import { matchesA2UIDynamicKind } from "../v0_9/behavior.js";
import { readDataPointer, resolveBindingPath } from "../v0_9/bindings.js";

const DataBindingSchema = z.object({ "@path": z.string() }).strict();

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
  resolveDynamicValue(value, behavior, dataModel, scopePath) {
    const resolved = visitDynamicValue(value, (path) =>
      readDataPointer(dataModel, resolveBindingPath(scopePath, path)),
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
): unknown {
  if (isRecord(value) && Object.hasOwn(value, "@path")) {
    const path = DataBindingSchema.parse(value)["@path"];
    if (read !== undefined) return read(path);
    readDataPointer(undefined, resolveBindingPath("/", path));
    return undefined;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => visitDynamicValue(item, read)));
  }
  if (!isRecord(value)) return value;

  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, nested]) => {
        if (key.startsWith("@") && !key.startsWith("@@")) {
          throw new TypeError(`Unsupported A2UI 1.0 dynamic key "${key}"`);
        }
        return [
          key.startsWith("@@") ? key.slice(1) : key,
          visitDynamicValue(nested, read),
        ];
      }),
    ),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
