import type { A2UIComponentAction } from "../catalog/types.js";
import type { A2UIRendererError } from "../errors/types.js";
import type {
  A2UIComponentSnapshot,
  A2UIEngine,
  A2UIRegisteredCatalog,
  A2UISurfaceSnapshot,
} from "./types.js";

export interface A2UIV1SurfaceSnapshot extends Omit<
  A2UISurfaceSnapshot,
  "version" | "theme" | "catalogId" | "components"
> {
  readonly version: "1.0";
  readonly catalogId?: string;
  readonly components: Readonly<
    Record<string, A2UIComponentSnapshot & { readonly catalogId: string }>
  >;
}

export type A2UIRenderingSurface = A2UISurfaceSnapshot | A2UIV1SurfaceSnapshot;

export interface A2UIRenderingEngine extends Pick<
  A2UIEngine,
  "subscribeSurface"
> {
  getSurface(surfaceId: string): A2UIRenderingSurface | undefined;
}

export const A2UI_ENGINE_INTERNALS = Symbol("A2UI_ENGINE_INTERNALS");

export interface A2UIEngineInternals {
  getCatalog(catalogId: string): A2UIRegisteredCatalog | undefined;
  getSurfaceError(surfaceId: string): A2UIRendererError | undefined;
  reportError(error: A2UIRendererError): void;
  setDataValue(surfaceId: string, path: string, value: unknown): void;
  dispatchAction(
    surfaceId: string,
    componentId: string,
    scopePath: string,
    action: A2UIComponentAction,
  ): void;
}

export type A2UIEngineWithInternals = A2UIEngine & {
  readonly [A2UI_ENGINE_INTERNALS]: A2UIEngineInternals;
};

export function getA2UIEngineInternals(
  engine: A2UIRenderingEngine,
): A2UIEngineInternals {
  const candidate = engine as Partial<
    Pick<A2UIEngineWithInternals, typeof A2UI_ENGINE_INTERNALS>
  >;
  const internals = candidate[A2UI_ENGINE_INTERNALS];

  if (internals === undefined) {
    throw new TypeError(
      "A2UIProvider received an engine that was not created by createA2UIEngine",
    );
  }

  return internals;
}
