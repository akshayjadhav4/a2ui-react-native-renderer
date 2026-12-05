import { z } from "zod/v4";

interface CatalogSchemas {
  readonly id: string;
  readonly components: Readonly<Record<string, { readonly schema: unknown }>>;
  readonly functions?: readonly {
    readonly name: string;
    readonly args: unknown;
  }[];
  readonly themeSchema?: unknown;
}

/** Direct engine construction must enforce the same schema version as helpers. */
export function validateCatalogSchemas(
  catalogs: readonly CatalogSchemas[],
): void {
  for (const catalog of catalogs) {
    for (const [name, component] of Object.entries(catalog.components)) {
      assertObjectSchema(component.schema, `${catalog.id}.components.${name}`);
    }
    for (const fn of catalog.functions ?? []) {
      assertObjectSchema(fn.args, `${catalog.id}.functions.${fn.name}.args`);
    }
    if (catalog.themeSchema !== undefined) {
      assertObjectSchema(catalog.themeSchema, `${catalog.id}.theme`);
    }
  }
}

function assertObjectSchema(schema: unknown, path: string): void {
  if (!(schema instanceof z.ZodObject)) {
    throw new TypeError(
      `A2UI catalog requires a Zod 4 object schema at ${path}`,
    );
  }
}
