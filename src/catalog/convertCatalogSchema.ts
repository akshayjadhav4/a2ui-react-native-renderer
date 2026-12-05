import { z } from "zod/v4";
import type { $ZodChecks } from "zod/v4/core";

import {
  getA2UISchemaMarker,
  isA2UISchemaMarkerUnchanged,
} from "../protocol/schemaMarker.js";

export type A2UIJsonSchema = Record<string, unknown>;

export interface CatalogSchemaRules {
  readonly reference: (
    marker: NonNullable<ReturnType<typeof getA2UISchemaMarker>>,
    path: string,
  ) => A2UIJsonSchema;
  readonly validatePropertyName?: (name: string, path: string) => void;
}

const legacyRules: CatalogSchemaRules = {
  reference({ name, protocol }, path) {
    if (protocol !== "0.9") throw unsupported(path);
    return {
      $ref: `https://a2ui.org/specification/v0_9/common_types.json#/$defs/${name}`,
      ...(name === "ComponentId" ? { minLength: 1 } : {}),
    };
  },
};

export function isRequiredCatalogProperty(schema: z.ZodType): boolean {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return false;
  }
  if (schema instanceof z.ZodNullable) {
    return isRequiredCatalogProperty(schema.unwrap() as z.ZodType);
  }
  return true;
}

export function convertCatalogSchema(
  schema: z.ZodType,
  path: string,
  rules: CatalogSchemaRules = legacyRules,
): A2UIJsonSchema {
  let result: A2UIJsonSchema;
  // Refinements on wrappers, literals, objects, and unions have no faithful
  // representation in the supported wire schema subset.
  if (
    !(schema instanceof z.ZodString) &&
    !(schema instanceof z.ZodNumber) &&
    !(schema instanceof z.ZodArray) &&
    (schema._zod.def.checks?.length ?? 0) > 0
  )
    throw unsupported(path);
  const underlying = unwrapA2UIWrappers(schema);
  const marker = getA2UISchemaMarker(underlying);
  if (marker !== undefined && !isA2UISchemaMarkerUnchanged(underlying)) {
    throw unsupported(path);
  }

  if (schema instanceof z.ZodOptional) {
    result = convertCatalogSchema(schema.unwrap() as z.ZodType, path, rules);
  } else if (schema instanceof z.ZodNullable) {
    result = {
      anyOf: [
        convertCatalogSchema(schema.unwrap() as z.ZodType, path, rules),
        { type: "null" },
      ],
    };
  } else if (schema instanceof z.ZodDefault) {
    const value: unknown = schema._zod.def.defaultValue;
    result = {
      ...convertCatalogSchema(schema.unwrap() as z.ZodType, path, rules),
      default: cloneJsonValue(value, path, new WeakSet()),
    };
  } else if (marker !== undefined) {
    result = rules.reference(marker, path);
  } else if (schema instanceof z.ZodString) {
    result = convertString(schema, path);
  } else if (schema instanceof z.ZodNumber) {
    result = convertNumber(schema, path);
  } else if (schema instanceof z.ZodBoolean) {
    if (schema._zod.def.coerce) throw unsupported(path);
    result = { type: "boolean" };
  } else if (schema instanceof z.ZodLiteral) {
    if (schema.values.size !== 1) throw unsupported(path);
    const value: unknown = schema.values.values().next().value;
    if (!isJsonScalar(value)) throw unsupported(path);
    result = { const: value };
  } else if (schema instanceof z.ZodEnum) {
    if (schema.options.some((option: unknown) => typeof option !== "string"))
      throw unsupported(path);
    result = {
      type: "string",
      enum: [...(schema.options as readonly string[])],
    };
  } else if (schema instanceof z.ZodArray) {
    result = {
      type: "array",
      items: convertCatalogSchema(
        schema.element as z.ZodType,
        `${path}[]`,
        rules,
      ),
      ...convertLengthChecks(schema, path, "minItems", "maxItems"),
    };
  } else if (schema instanceof z.ZodObject) {
    result = convertCatalogObjectSchema(schema, path, rules);
  } else if (schema instanceof z.ZodUnion) {
    result = {
      anyOf: (schema.options as readonly z.ZodType[]).map((option) =>
        convertCatalogSchema(option, path, rules),
      ),
    };
  } else {
    throw unsupported(path);
  }

  return schema.description === undefined ||
    (marker !== undefined && schema.description === `A2UI:${marker.name}`)
    ? result
    : { ...result, description: schema.description };
}

function checks(schema: z.ZodType): $ZodChecks["_zod"]["def"][] {
  return (schema._zod.def.checks ?? []).map(
    (check) => (check as $ZodChecks)._zod.def,
  );
}

function convertLengthChecks(
  schema: z.ZodString | z.ZodArray,
  path: string,
  minimum: string,
  maximum: string,
): A2UIJsonSchema {
  const result: A2UIJsonSchema = {};
  const seen = new Set<string>();
  for (const check of checks(schema)) {
    if (check.check === "string_format" && schema instanceof z.ZodString) {
      if (
        check.format !== "regex" ||
        check.pattern?.flags !== "" ||
        seen.has("regex")
      )
        throw unsupported(path);
      seen.add("regex");
      result.pattern = check.pattern.source;
      continue;
    }
    if (
      check.check !== "min_length" &&
      check.check !== "max_length" &&
      check.check !== "length_equals"
    )
      throw unsupported(path);
    const min =
      check.check === "min_length"
        ? check.minimum
        : check.check === "length_equals"
          ? check.length
          : undefined;
    const max =
      check.check === "max_length"
        ? check.maximum
        : check.check === "length_equals"
          ? check.length
          : undefined;
    for (const [key, value] of [
      [minimum, min],
      [maximum, max],
    ] as const) {
      if (value === undefined) continue;
      if (!isJsonLength(value) || seen.has(key)) throw unsupported(path);
      seen.add(key);
      result[key] = value;
    }
  }
  return result;
}

function convertString(schema: z.ZodString, path: string): A2UIJsonSchema {
  if (schema._zod.def.coerce || schema instanceof z.ZodStringFormat)
    throw unsupported(path);
  return {
    type: "string",
    ...convertLengthChecks(schema, path, "minLength", "maxLength"),
  };
}

function convertNumber(schema: z.ZodNumber, path: string): A2UIJsonSchema {
  if (schema._zod.def.coerce) throw unsupported(path);
  if (
    schema instanceof z.ZodNumberFormat &&
    schema._zod.def.format !== "safeint"
  )
    throw unsupported(path);
  let safeInteger = schema instanceof z.ZodNumberFormat;
  const result: A2UIJsonSchema = { type: safeInteger ? "integer" : "number" };
  const seen = new Set<string>();
  for (const check of checks(schema)) {
    if (seen.has(check.check)) throw unsupported(path);
    seen.add(check.check);
    switch (check.check) {
      case "number_format":
        if (check.format !== "safeint") throw unsupported(path);
        result.type = "integer";
        safeInteger = true;
        break;
      case "greater_than":
      case "less_than": {
        if (typeof check.value !== "number" || !Number.isFinite(check.value))
          throw unsupported(path);
        const key =
          check.check === "greater_than"
            ? check.inclusive
              ? "minimum"
              : "exclusiveMinimum"
            : check.inclusive
              ? "maximum"
              : "exclusiveMaximum";
        result[key] = check.value;
        break;
      }
      case "multiple_of":
        if (
          typeof check.value !== "number" ||
          !Number.isFinite(check.value) ||
          check.value <= 0
        )
          throw unsupported(path);
        result.multipleOf = check.value;
        break;
      default:
        throw unsupported(path);
    }
  }
  if (safeInteger) {
    if (
      result.minimum === undefined ||
      Number(result.minimum) < Number.MIN_SAFE_INTEGER
    )
      result.minimum = Number.MIN_SAFE_INTEGER;
    if (
      result.maximum === undefined ||
      Number(result.maximum) > Number.MAX_SAFE_INTEGER
    )
      result.maximum = Number.MAX_SAFE_INTEGER;
  }
  return result;
}

export function assertCatalogObjectSchema(
  schema: z.ZodObject,
  path: string,
): void {
  if (
    !(schema instanceof z.ZodObject) ||
    (schema._zod.def.checks?.length ?? 0) > 0
  )
    throw unsupported(path);
  const catchall = schema._zod.def.catchall;
  if (
    catchall !== undefined &&
    !(catchall instanceof z.ZodNever) &&
    !(catchall instanceof z.ZodUnknown)
  )
    throw unsupported(`${path}.catchall`);
}

export function convertCatalogObjectSchema(
  schema: z.ZodObject,
  path: string,
  rules: CatalogSchemaRules,
) {
  assertCatalogObjectSchema(schema, path);
  const shape = schema.shape as Record<string, z.ZodType>;
  const properties = Object.fromEntries(
    Object.entries(shape).map(([name, child]) => {
      const propertyPath = `${path}.${name}`;
      rules.validatePropertyName?.(name, propertyPath);
      return [name, convertCatalogSchema(child, propertyPath, rules)];
    }),
  );
  const required = Object.entries(shape)
    .filter(([, child]) => isRequiredCatalogProperty(child))
    .map(([name]) => name);
  return {
    type: "object" as const,
    properties,
    ...(required.length === 0 ? {} : { required }),
    ...(schema._zod.def.catchall instanceof z.ZodNever
      ? { additionalProperties: false }
      : {}),
  };
}

function isJsonScalar(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isJsonLength(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function unwrapA2UIWrappers(schema: z.ZodType): z.ZodType {
  let current = schema;
  while (
    current instanceof z.ZodOptional ||
    current instanceof z.ZodNullable ||
    current instanceof z.ZodDefault
  ) {
    current = current.unwrap() as z.ZodType;
  }
  return current;
}

function cloneJsonValue(
  value: unknown,
  path: string,
  seen: WeakSet<object>,
): unknown {
  if (isJsonScalar(value)) return value;
  if (typeof value !== "object" || value === null || seen.has(value)) {
    throw unsupported(path);
  }

  seen.add(value);
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw unsupported(path);
    const result = Array.from({ length: value.length }, (_, index) => {
      if (!Object.hasOwn(value, index)) throw unsupported(path);
      return cloneJsonValue(value[index], path, seen);
    });
    seen.delete(value);
    return result;
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw unsupported(path);
  }
  const result: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") throw unsupported(path);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !("value" in descriptor)) {
      throw unsupported(path);
    }
    if (descriptor.enumerable) {
      Object.defineProperty(result, key, {
        value: cloneJsonValue(descriptor.value as unknown, path, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  seen.delete(value);
  return result;
}

function unsupported(path: string): TypeError {
  return new TypeError(`Unsupported catalog schema at ${path}`);
}
