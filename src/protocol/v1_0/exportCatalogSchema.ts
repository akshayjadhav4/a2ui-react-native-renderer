import type { z } from "zod";

import {
  convertCatalogObjectSchema,
  type A2UIJsonSchema,
  type CatalogSchemaRules,
} from "../../catalog/convertCatalogSchema.js";

const RETURN_TYPES = [
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "validationResult",
  "any",
  "void",
] as const;
const ALLOWED_CALLERS = [
  "rendererOnly",
  "agentOnly",
  "rendererOrAgent",
] as const;
const IDENTIFIER = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

interface ComponentDefinition {
  readonly schema: z.AnyZodObject;
  readonly presenter?: (...args: never[]) => unknown;
  readonly description?: string;
  readonly allowedParents?: readonly string[];
  readonly allowedChildren?: readonly string[];
}

interface FunctionDefinition {
  readonly name: string;
  readonly args: z.AnyZodObject;
  readonly execute?: (...args: never[]) => unknown;
  readonly returnType: (typeof RETURN_TYPES)[number];
  readonly allowedCallers?: (typeof ALLOWED_CALLERS)[number];
  readonly requiresUserActivation?: boolean;
  readonly description?: string;
}

interface CatalogDefinition {
  readonly id: string;
  readonly instructions?: string;
  readonly components: Readonly<Record<string, ComponentDefinition>>;
  readonly functions?: readonly FunctionDefinition[];
}

interface CatalogSchemaDocument {
  readonly $schema: string;
  readonly catalogId: string;
  readonly protocolVersion: "1.0";
  readonly instructions?: string;
  readonly components: Readonly<Record<string, A2UIJsonSchema>>;
  readonly functions: Readonly<Record<string, A2UIJsonSchema>>;
  readonly $defs: {
    readonly anyComponent: A2UIJsonSchema | false;
    readonly anyFunction: A2UIJsonSchema | false;
  };
}

const schemaRules: CatalogSchemaRules = {
  reference({ name, protocol }, path) {
    if (protocol !== "1.0" && name !== "ChildList" && name !== "ComponentId") {
      throw new TypeError(`Unsupported 0.9 catalog schema at ${path}`);
    }
    return {
      $ref: `common_types.json#/$defs/${name}`,
      ...(name === "ComponentId" ? { minLength: 1 } : {}),
    };
  },
  validatePropertyName: validateIdentifier,
};

export function exportCatalogSchema(
  catalog: CatalogDefinition,
): CatalogSchemaDocument {
  if (typeof catalog.id !== "string" || catalog.id.trim().length === 0) {
    throw new TypeError("A2UI catalog id must be a non-empty string");
  }

  const components = Object.fromEntries(
    Object.entries(catalog.components).map(([name, definition]) => [
      name,
      convertComponent(name, definition),
    ]),
  );
  const functions = new Map<string, A2UIJsonSchema>();
  for (const definition of catalog.functions ?? []) {
    if (functions.has(definition.name)) {
      throw new TypeError(
        `A2UI catalog contains duplicate function "${definition.name}"`,
      );
    }
    functions.set(definition.name, convertFunction(definition));
  }

  const anyComponent = unionOf("components", Object.keys(components));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    catalogId: catalog.id,
    protocolVersion: "1.0",
    ...textAnnotation("instructions", catalog.instructions, "instructions"),
    components,
    functions: Object.fromEntries(functions),
    $defs: {
      anyComponent:
        anyComponent === false
          ? false
          : { ...anyComponent, discriminator: { propertyName: "component" } },
      anyFunction: unionOf("functions", [...functions.keys()]),
    },
  };
}

function convertComponent(
  name: string,
  definition: ComponentDefinition,
): A2UIJsonSchema {
  const path = `components.${name}`;
  validateIdentifier(name, path);
  if (name === "Surface") {
    throw new TypeError(`Reserved A2UI component name at ${path}`);
  }

  // The message schema closes the component after applying the shared envelope.
  const { type, properties, required } = convertCatalogObjectSchema(
    definition.schema,
    path,
    schemaRules,
  );
  for (const name of ["id", "component"]) {
    if (Object.hasOwn(properties, name)) {
      throw new TypeError(
        `Reserved A2UI component property at ${path}.${name}`,
      );
    }
  }

  return {
    type,
    ...textAnnotation(
      "description",
      definition.description,
      `${path}.description`,
    ),
    ...compositionRule("allowedParents", definition.allowedParents, path),
    ...compositionRule("allowedChildren", definition.allowedChildren, path),
    properties: { component: { const: name }, ...properties },
    required: ["component", ...(required ?? [])],
  };
}

function convertFunction(definition: FunctionDefinition): A2UIJsonSchema {
  const {
    name,
    returnType,
    allowedCallers = "rendererOnly",
    requiresUserActivation,
  } = definition;
  const path = `functions.${name}`;
  validateIdentifier(name, path);
  if (!RETURN_TYPES.includes(returnType)) {
    throw new TypeError(`Invalid A2UI return type at ${path}.returnType`);
  }
  if (!ALLOWED_CALLERS.includes(allowedCallers)) {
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

  const args = convertCatalogObjectSchema(
    definition.args,
    `${path}.args`,
    schemaRules,
  );
  return {
    type: "object",
    ...textAnnotation(
      "description",
      definition.description,
      `${path}.description`,
    ),
    returnType,
    allowedCallers,
    ...(requiresUserActivation === undefined ? {} : { requiresUserActivation }),
    properties: { "@call": { const: name }, args },
    required: args.required === undefined ? ["@call"] : ["@call", "args"],
  };
}

function validateIdentifier(name: string, path: string): void {
  if (typeof name !== "string" || !IDENTIFIER.test(name)) {
    throw new TypeError(`Invalid A2UI catalog identifier at ${path}`);
  }
}

function textAnnotation(key: string, value: string | undefined, path: string) {
  if (value === undefined) return {};
  if (typeof value !== "string") {
    throw new TypeError(`Expected a string at ${path}`);
  }
  return { [key]: value };
}

function compositionRule(
  key: "allowedParents" | "allowedChildren",
  values: readonly string[] | undefined,
  path: string,
) {
  if (values === undefined) return {};
  const rulePath = `${path}.${key}`;
  if (!Array.isArray(values)) {
    throw new TypeError(`Expected a list at ${rulePath}`);
  }
  const names = [...(values as readonly string[])];
  for (const name of names) validateIdentifier(name, rulePath);
  if (new Set(names).size !== names.length) {
    throw new TypeError(`Duplicate A2UI component name at ${rulePath}`);
  }
  return { [key]: names };
}

function unionOf(kind: "components" | "functions", names: readonly string[]) {
  return names.length === 0
    ? false
    : {
        oneOf: names.map((name) => ({
          $ref: `#/${kind}/${encodeURIComponent(name)}`,
        })),
      };
}
