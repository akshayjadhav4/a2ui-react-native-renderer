import { z } from "zod/v4";

import type { A2UIFunctionDefinition } from "./types.js";
import {
  convertCatalogSchema,
  assertCatalogObjectSchema,
  isRequiredCatalogProperty,
} from "./convertCatalogSchema.js";

const COMMON_TYPES_URI =
  "https://a2ui.org/specification/v0_9/common_types.json";
const RETURN_TYPES = [
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "any",
  "void",
] as const;

export function convertFunctionSchema(
  definition: A2UIFunctionDefinition,
): Record<string, unknown> {
  const path = `functions.${definition.name}`;
  assertCatalogObjectSchema(definition.args, `${path}.args`);

  const shape = definition.args.shape as Record<string, z.ZodType>;
  const properties = Object.fromEntries(
    Object.entries(shape).map(([name, schema]) => {
      const argumentPath = `${path}.args.${name}`;
      if (acceptsNullLiteral(schema) || overlapsResolverShape(schema)) {
        throw new TypeError(`Unsupported catalog schema at ${argumentPath}`);
      }
      return [
        name,
        {
          anyOf: [
            convertCatalogSchema(schema, argumentPath),
            { $ref: `${COMMON_TYPES_URI}#/$defs/DataBinding` },
            { $ref: `${COMMON_TYPES_URI}#/$defs/FunctionCall` },
          ],
        },
      ];
    }),
  );
  const required = Object.entries(shape)
    .filter(([, schema]) => isRequiredCatalogProperty(schema))
    .map(([name]) => name);
  const expectedReturnType =
    definition.returns === "unknown" ? "any" : definition.returns;

  return {
    type: "object",
    ...(definition.description === undefined
      ? {}
      : { description: definition.description }),
    properties: {
      call: { const: definition.name },
      args: {
        type: "object",
        properties,
        ...(required.length === 0 ? {} : { required }),
        ...(definition.args._zod.def.catchall instanceof z.ZodNever
          ? { additionalProperties: false }
          : {}),
      },
      returnType: {
        type: "string",
        enum: [...RETURN_TYPES],
        default: expectedReturnType,
        description: `Declared return kind: ${definition.returns}. The renderer validates the result using this kind; the wire returnType field does not control validation.`,
      },
    },
    required: required.length === 0 ? ["call"] : ["call", "args"],
    additionalProperties: false,
  };
}

function acceptsNullLiteral(schema: z.ZodType): boolean {
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodNull) {
    return true;
  }
  if (schema instanceof z.ZodOptional) {
    return acceptsNullLiteral(schema.unwrap() as z.ZodType);
  }
  if (schema instanceof z.ZodDefault) {
    return acceptsNullLiteral(schema.unwrap() as z.ZodType);
  }
  if (schema instanceof z.ZodLiteral) return schema.values.has(null);
  if (schema instanceof z.ZodUnion) {
    return (schema.options as readonly z.ZodType[]).some(acceptsNullLiteral);
  }
  return false;
}

function overlapsResolverShape(schema: z.ZodType): boolean {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    const inner: unknown = schema.unwrap();
    return overlapsResolverShape(inner as z.ZodType);
  }
  if (schema instanceof z.ZodUnion) {
    return (schema.options as readonly z.ZodType[]).some(overlapsResolverShape);
  }
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodType>;
    return Object.hasOwn(shape, "path") || Object.hasOwn(shape, "call");
  }
  return false;
}
