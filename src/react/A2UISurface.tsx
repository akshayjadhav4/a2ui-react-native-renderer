import {
  createElement,
  memo,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { A2UIRendererError } from "../errors/types.js";
import { A2UIErrorBoundary } from "../errors/ErrorBoundary.js";
import {
  A2UIRecoveryFallback,
  type A2UIFallbackRenderer,
  type A2UIRecoveryConfig,
} from "../errors/DevelopmentFallback.js";
import type { A2UIDiagnosticsMode } from "../errors/diagnostics.js";
import {
  getA2UIEngineInternals,
  type A2UIRenderingEngine,
} from "../engine/internals.js";
import type { A2UIEngine } from "../engine/types.js";
import { A2UIComponentNode } from "../rendering/presenterAdapter.js";
import {
  A2UIProvider,
  useA2UIEngineContext,
  type A2UIContextEngine,
} from "./A2UIProvider.js";

export interface A2UISurfaceProps<Engine = A2UIEngine> {
  readonly engine?: Engine;
  readonly surfaceId: string;
  readonly diagnostics?: A2UIDiagnosticsMode;
  readonly renderFallback?: A2UIFallbackRenderer;
  readonly renderPending?: (pending: {
    readonly surfaceId: string;
    readonly componentId: string;
    readonly kind: "root" | "component";
  }) => ReactNode;
}

export const A2UISurface = memo(function A2UISurface({
  engine,
  ...props
}: A2UISurfaceProps<A2UIContextEngine>): ReactNode {
  const content = createElement(A2UISurfaceFromContext, props);
  return engine === undefined
    ? content
    : createElement(A2UIProvider, { engine }, content);
});

type SurfaceContentProps = Omit<A2UISurfaceProps, "engine">;

const A2UISurfaceFromContext = memo(function A2UISurfaceFromContext(
  props: SurfaceContentProps,
): ReactNode {
  const engine = useA2UIEngineContext();
  return createElement(A2UISurfaceContent, { ...props, engine });
});

export const A2UISurfaceContent = memo(function A2UISurfaceContent({
  engine,
  surfaceId,
  diagnostics = "auto",
  renderFallback,
  renderPending,
}: SurfaceContentProps & { readonly engine: A2UIRenderingEngine }): ReactNode {
  const source = useRef({ engine, surfaceId, generation: 0 });
  if (
    source.current.engine !== engine ||
    source.current.surfaceId !== surfaceId
  ) {
    source.current = {
      engine,
      surfaceId,
      generation: source.current.generation + 1,
    };
  }
  const internals = getA2UIEngineInternals(engine);
  const subscribe = useCallback(
    (listener: () => void) => engine.subscribeSurface(surfaceId, listener),
    [engine, surfaceId],
  );
  const getSnapshot = useCallback(
    () => engine.getSurface(surfaceId),
    [engine, surfaceId],
  );
  const surface = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const surfaceError = useA2UISurfaceError(engine, surfaceId);
  const recovery = useMemo<A2UIRecoveryConfig>(
    () => ({
      diagnostics,
      ...(renderFallback === undefined ? {} : { renderFallback }),
    }),
    [diagnostics, renderFallback],
  );

  if (surface === undefined) {
    return surfaceError === undefined
      ? null
      : createElement(A2UIRecoveryFallback, {
          ...recovery,
          error: surfaceError,
        });
  }

  const { rootId } = surface;
  if (rootId === null) {
    return surfaceError === undefined
      ? (renderPending?.({ surfaceId, componentId: "root", kind: "root" }) ??
          null)
      : createElement(A2UIRecoveryFallback, {
          ...recovery,
          error: surfaceError,
        });
  }

  return createElement(
    A2UIErrorBoundary,
    {
      key: source.current.generation,
      resetKey: surface.revision,
      createError: (cause) =>
        createSurfaceError(surfaceId, surface.catalogId, cause),
      reportError: (error) => {
        internals.reportError(error);
      },
      renderFallback: (error) =>
        createElement(A2UIRecoveryFallback, { ...recovery, error }),
    },
    createElement(A2UIComponentNode, {
      engine,
      surfaceId,
      componentId: rootId,
      scopePath: "/",
      recovery,
      ...(renderPending === undefined ? {} : { renderPending }),
    }),
  );
});

function useA2UISurfaceError(
  engine: A2UIRenderingEngine,
  surfaceId: string,
): A2UIRendererError | undefined {
  const subscribe = useCallback(
    (listener: () => void) => engine.subscribeSurface(surfaceId, listener),
    [engine, surfaceId],
  );
  const getSnapshot = useCallback(
    () =>
      engine.getSurface(surfaceId)?.rootId != null
        ? undefined
        : getA2UIEngineInternals(engine).getSurfaceError(surfaceId),
    [engine, surfaceId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function createSurfaceError(
  surfaceId: string,
  catalogId: string | undefined,
  cause: unknown,
): A2UIRendererError {
  return {
    code: "PRESENTER_ERROR",
    message: "A2UI surface failed to render",
    severity: "error",
    surfaceId,
    ...(catalogId === undefined ? {} : { catalogId }),
    cause,
  };
}
