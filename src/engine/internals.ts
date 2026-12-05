import type { A2UIPropBindingRules } from "../rendering/resolveProps.js";
import type {
  A2UIAccessibility,
  A2UIComponentAction,
  A2UIExtensionMetadata,
  A2UIValidationState,
} from "../catalog/types.js";
import type { A2UIRendererError } from "../errors/types.js";
import type { Action as ProtocolAction } from "../protocol/v1_0/actions.js";
import type {
  A2UIComponentSnapshot,
  A2UIEngine,
  A2UIRegisteredCatalog,
  A2UISurfaceSnapshot,
} from "./types.js";

export interface A2UIRenderingSurface extends Omit<
  A2UISurfaceSnapshot,
  "version" | "catalogId" | "components"
> {
  readonly catalogId?: string;
  readonly components: Readonly<Record<string, A2UIRenderingComponent>>;
}

export interface A2UIRenderingComponent extends A2UIComponentSnapshot {
  readonly catalogId?: string;
}

export interface A2UIRenderingEngine extends Pick<
  A2UIEngine,
  "subscribeSurface"
> {
  getSurface(surfaceId: string): A2UIRenderingSurface | undefined;
}

export const A2UI_ENGINE_INTERNALS = Symbol("A2UI_ENGINE_INTERNALS");

export type A2UIRenderingCatalog = Pick<
  A2UIRegisteredCatalog,
  "id" | "components"
>;

export interface A2UIEngineInternals {
  readonly readBindingPath: A2UIPropBindingRules["readBindingPath"];
  readonly tracksCollectionIndices?: boolean;
  getComponentCatalogId(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent | undefined,
  ): string | undefined;
  getBindingRules(
    catalogId: string,
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
  ): A2UIPropBindingRules;
  resolveValidation?(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
    scopePath: string,
    collectionIndex: number | undefined,
    onPending: (start: () => Promise<void>) => void,
  ): A2UIValidationState | undefined;
  resolveAccessibility?(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
    scopePath: string,
    collectionIndex: number | undefined,
    onPending: (start: () => Promise<void>) => void,
  ): A2UIAccessibility | undefined;
  getCatalog(catalogId: string): A2UIRenderingCatalog | undefined;
  getSurfaceError(surfaceId: string): A2UIRendererError | undefined;
  reportError(error: A2UIRendererError): void;
  setDataValue(surfaceId: string, path: string, value: unknown): void;
  dispatchAction(
    surfaceId: string,
    componentId: string,
    scopePath: string,
    action: A2UIComponentAction | ProtocolAction,
    collectionIndex?: number,
    metadata?: A2UIExtensionMetadata,
  ): void;
}

interface A2UIInternalEngine extends A2UIRenderingEngine {
  readonly [A2UI_ENGINE_INTERNALS]: A2UIEngineInternals;
}

export type A2UIEngineWithInternals = A2UIEngine & A2UIInternalEngine;

export function getA2UIEngineInternals(
  engine: A2UIRenderingEngine,
): A2UIEngineInternals {
  if (!hasEngineInternals(engine)) {
    throw new TypeError(
      "A2UIProvider received an engine that was not created by createA2UIEngine",
    );
  }

  return engine[A2UI_ENGINE_INTERNALS];
}

function hasEngineInternals(
  engine: A2UIRenderingEngine,
): engine is A2UIInternalEngine {
  return (
    A2UI_ENGINE_INTERNALS in engine &&
    engine[A2UI_ENGINE_INTERNALS] !== undefined
  );
}
