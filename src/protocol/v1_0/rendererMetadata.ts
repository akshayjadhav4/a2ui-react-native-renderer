import type { exportCatalogSchema } from "./exportCatalogSchema.js";
import { cloneJson, isJsonObject } from "./json.js";

type InlineCatalog = ReturnType<typeof exportCatalogSchema>;

export interface RendererCapabilitiesOptions {
  readonly agentCapabilities?: {
    readonly "1.0"?: { readonly acceptsInlineCatalogs?: boolean };
  };
  readonly inlineCatalogs?: readonly InlineCatalog[];
}

export interface RendererCapabilities {
  readonly "1.0": {
    readonly supportedCatalogIds: readonly string[];
    readonly inlineCatalogs?: readonly InlineCatalog[];
  };
}

export interface RendererDataModel {
  readonly version: "1.0";
  readonly surfaces: Readonly<
    Record<string, Readonly<Record<string, unknown>>>
  >;
}

export function prepareRendererCapabilities(
  supportedCatalogIds: readonly string[],
  options?: RendererCapabilitiesOptions,
): RendererCapabilities {
  const inlineCatalogs = options?.inlineCatalogs;
  if (
    options?.agentCapabilities?.["1.0"]?.acceptsInlineCatalogs !== true ||
    inlineCatalogs === undefined ||
    inlineCatalogs.length === 0
  ) {
    return Object.freeze({ "1.0": Object.freeze({ supportedCatalogIds }) });
  }

  const supported = new Set(supportedCatalogIds);
  const seen = new Set<string>();
  // JavaScript callers can supply documents outside the TypeScript contract.
  const documents: readonly { catalogId: string; protocolVersion: unknown }[] =
    inlineCatalogs;
  for (const { catalogId, protocolVersion } of documents) {
    if (protocolVersion !== "1.0" || !supported.has(catalogId)) {
      throw new TypeError(
        `Inline A2UI catalog "${catalogId}" must be registered for protocol 1.0`,
      );
    }
    if (seen.has(catalogId)) {
      throw new TypeError(`Duplicate inline A2UI catalog "${catalogId}"`);
    }
    seen.add(catalogId);
  }

  return Object.freeze({
    "1.0": Object.freeze({
      supportedCatalogIds,
      inlineCatalogs: cloneJson(inlineCatalogs) as readonly InlineCatalog[],
    }),
  });
}

export function prepareRendererDataModel(
  surfaceIds: readonly string[],
  getSurface: (id: string) =>
    | {
        readonly sendDataModel: boolean;
        readonly dataModel: unknown;
      }
    | undefined,
): RendererDataModel | undefined {
  const entries: [string, Readonly<Record<string, unknown>>][] = [];
  for (const id of new Set(surfaceIds)) {
    const surface = getSurface(id);
    if (surface?.sendDataModel !== true) continue;
    if (!isJsonObject(surface.dataModel)) {
      throw new TypeError(
        `A2UI surface "${id}" must have a JSON object data model for renderer metadata`,
      );
    }
    // Array deletions preserve indices in memory. JSON represents those slots as null.
    const model = cloneJson(surface.dataModel, true) as Readonly<
      Record<string, unknown>
    >;
    entries.push([id, model]);
  }

  return entries.length === 0
    ? undefined
    : Object.freeze({
        version: "1.0",
        surfaces: Object.freeze(Object.fromEntries(entries)),
      });
}
