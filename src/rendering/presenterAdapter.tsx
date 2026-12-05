import {
  createElement,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type {
  A2UIAccessibility,
  A2UIComponentAction,
  A2UIExtensionMetadata,
  A2UIPresenter,
  A2UIPresenterProps,
  A2UIResolvedChild,
  A2UIValidationState,
} from "../catalog/types.js";
import {
  getA2UIEngineInternals,
  type A2UIRenderingCatalog,
  type A2UIRenderingEngine,
  type A2UIEngineInternals,
  type A2UIRenderingSurface,
} from "../engine/internals.js";
import type { A2UIComponentSnapshot } from "../engine/types.js";
import type { A2UIRendererError } from "../errors/types.js";
import type { A2UISurfaceProps } from "../react/A2UISurface.js";
import { A2UIErrorBoundary } from "../errors/ErrorBoundary.js";
import {
  A2UIRecoveryFallback,
  type A2UIRecoveryConfig,
} from "../errors/DevelopmentFallback.js";
import { readDataPointer } from "../protocol/dataPointer.js";
import { matchesA2UIDynamicKind } from "../catalog/schemaBehavior.js";
import {
  A2UIPendingFunctionCall,
  isA2UIFunctionInvocationError,
} from "../errors/functionInvocation.js";
import {
  resolvePresenterProps,
  type A2UIDataSetter,
  type A2UIDataWrite,
  type A2UISetterFactory,
} from "./resolveProps.js";

import { equalPresenterValues } from "./equalPresenterValues.js";

export interface A2UIComponentNodeProps {
  readonly engine: A2UIRenderingEngine;
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scopePath: string;
  readonly collectionIndex?: number | undefined;
  readonly recovery: A2UIRecoveryConfig;
  readonly renderPending?: NonNullable<A2UISurfaceProps["renderPending"]>;
}

interface ResolvedPresenter {
  readonly presenter: A2UIPresenter<Record<string, unknown>>;
  readonly props: Record<string, unknown>;
  readonly validation?: A2UIValidationState;
  readonly pendingFunctions?: readonly (() => Promise<void>)[];
  readonly accessibility?: A2UIAccessibility;
  readonly templateIndices?: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

type PresenterResolution =
  | { readonly success: true; readonly value: ResolvedPresenter }
  | { readonly success: false; readonly pending: A2UIPendingFunctionCall }
  | { readonly success: false; readonly error: A2UIRendererError };

interface PresenterHostProps {
  readonly presenter: A2UIPresenter<Record<string, unknown>>;
  readonly sourceComponent: A2UIComponentSnapshot | undefined;
  readonly input: A2UIPresenterProps<Record<string, unknown>>;
}

const PresenterHost = memo(
  function PresenterHost({ presenter, input }: PresenterHostProps): ReactNode {
    return createElement(presenter, input);
  },
  (previous, next) => {
    const a = previous.input;
    const b = next.input;
    return (
      previous.presenter === next.presenter &&
      previous.sourceComponent === next.sourceComponent &&
      a.surfaceId === b.surfaceId &&
      a.componentId === b.componentId &&
      Object.is(a.theme, b.theme) &&
      a.scope.path === b.scope.path &&
      Object.is(a.scope.value, b.scope.value) &&
      a.renderChild === b.renderChild &&
      a.dispatch === b.dispatch &&
      equalPresenterValues(a.accessibility, b.accessibility) &&
      equalPresenterValues(a.validation, b.validation) &&
      equalPresenterValues(a.props, b.props)
    );
  },
);

export function A2UIComponentNode({
  engine,
  surfaceId,
  componentId,
  scopePath,
  collectionIndex,
  recovery,
  renderPending,
}: A2UIComponentNodeProps): ReactNode {
  const subscribe = useCallback(
    (listener: () => void) => engine.subscribeSurface(surfaceId, listener),
    [engine, surfaceId],
  );
  const getSnapshot = useCallback(
    () => engine.getSurface(surfaceId),
    [engine, surfaceId],
  );
  const surface = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const internals = getA2UIEngineInternals(engine);
  const sourceComponent =
    surface !== undefined &&
    Object.prototype.hasOwnProperty.call(surface.components, componentId)
      ? surface.components[componentId]
      : undefined;
  const catalogId =
    surface === undefined
      ? undefined
      : internals.getComponentCatalogId(surface, sourceComponent);
  const theme = surface?.theme;
  const isPending =
    sourceComponent === undefined &&
    (surface?.pendingComponentIds.includes(componentId) ?? false);
  const setData = useCallback<A2UIDataSetter>(
    (write: A2UIDataWrite): void => {
      const currentSurface = engine.getSurface(surfaceId);
      const currentComponent =
        currentSurface !== undefined &&
        Object.prototype.hasOwnProperty.call(
          currentSurface.components,
          componentId,
        )
          ? currentSurface.components[componentId]
          : undefined;
      const currentBinding = readNestedProperty(
        currentComponent?.props,
        write.propertyPath,
      );
      if (!matchesA2UIDynamicKind(write.value, write.behavior)) {
        internals.reportError({
          code: "BINDING_ERROR",
          message: `A2UI component "${componentId}" setter received an invalid ${write.behavior.kind} value`,
          severity: "error",
          surfaceId,
          ...(catalogId === undefined ? {} : { catalogId }),
          componentId,
          path: write.path,
        });
        return;
      }
      const currentBindingPath = internals.readBindingPath(currentBinding);
      if (
        currentComponent !== sourceComponent ||
        currentBindingPath !== write.bindingPath
      ) {
        internals.reportError({
          code: "BINDING_ERROR",
          message: `A2UI component "${componentId}" setter is stale`,
          severity: "error",
          surfaceId,
          ...(catalogId === undefined ? {} : { catalogId }),
          componentId,
          path: write.path,
        });
        return;
      }
      internals.setDataValue(surfaceId, write.path, write.value);
    },
    [engine, surfaceId, componentId, catalogId, internals, sourceComponent],
  );

  const createSetter = useMemo<A2UISetterFactory>(() => {
    const setters = new Map<string, (value: unknown) => void>();
    return (binding: Omit<A2UIDataWrite, "value">) => {
      const key = JSON.stringify([
        binding.propertyPath,
        binding.path,
        binding.bindingPath,
        binding.behavior.kind,
      ]);
      let setter = setters.get(key);
      if (setter === undefined) {
        setter = (value: unknown): void => {
          setData({ ...binding, value });
        };
        setters.set(key, setter);
      }
      return setter;
    };
  }, [setData, scopePath]);

  const resolution = useMemo(
    () =>
      surface === undefined || isPending
        ? null
        : resolvePresenter(
            internals,
            catalogId === undefined
              ? undefined
              : internals.getCatalog(catalogId),
            catalogId,
            surface,
            componentId,
            scopePath,
            collectionIndex,
            setData,
            createSetter,
          ),
    [
      surface,
      catalogId,
      isPending,
      internals,
      componentId,
      scopePath,
      collectionIndex,
      setData,
      createSetter,
    ],
  );
  useEffect(() => {
    if (resolution === null) return;
    if (resolution.success) {
      for (const start of resolution.value.pendingFunctions ?? []) void start();
    } else if ("pending" in resolution) {
      void resolution.pending.start();
    } else {
      internals.reportError(resolution.error);
    }
  }, [internals, resolution]);

  // Batched deletion/recreation can repeat a revision with a new component.
  const resetKey = useMemo(
    () => ({ revision: surface?.revision, sourceComponent, scopePath }),
    [surface?.revision, sourceComponent, scopePath],
  );

  const templateIndices = resolution?.success
    ? resolution.value.templateIndices
    : undefined;
  const renderChild = useCallback(
    (childId: string, childScopePath = scopePath): ReactNode =>
      createElement(A2UIComponentNode, {
        key: `${childId}:${childScopePath}`,
        engine,
        surfaceId,
        componentId: childId,
        scopePath: childScopePath,
        collectionIndex:
          templateIndices?.get(childId)?.get(childScopePath) ?? collectionIndex,
        recovery,
        ...(renderPending === undefined ? {} : { renderPending }),
      }),
    [
      engine,
      surfaceId,
      scopePath,
      collectionIndex,
      templateIndices,
      recovery,
      renderPending,
    ],
  );
  const dispatch = useCallback(
    (action: A2UIComponentAction, metadata?: A2UIExtensionMetadata): void => {
      internals.dispatchAction(
        surfaceId,
        componentId,
        scopePath,
        action,
        collectionIndex,
        metadata,
      );
    },
    [internals, surfaceId, componentId, scopePath, collectionIndex],
  );

  if (surface === undefined) return null;
  if (resolution === null || "pending" in resolution)
    return (
      renderPending?.({ surfaceId, componentId, kind: "component" }) ?? null
    );
  if (!resolution.success)
    return createElement(A2UIRecoveryFallback, {
      ...recovery,
      error: resolution.error,
    });

  return createElement(
    A2UIErrorBoundary,
    {
      resetKey,
      createError: (cause) =>
        createPresenterError(surface, catalogId, componentId, cause),
      reportError: (error) => {
        internals.reportError(error);
      },
      renderFallback: (error) =>
        createElement(A2UIRecoveryFallback, { ...recovery, error }),
    },
    createElement(PresenterHost, {
      presenter: resolution.value.presenter,
      sourceComponent,
      input: {
        props: resolution.value.props,
        surfaceId,
        componentId,
        ...(theme === undefined ? {} : { theme }),
        ...(resolution.value.validation === undefined
          ? {}
          : { validation: resolution.value.validation }),
        ...(resolution.value.accessibility === undefined
          ? {}
          : { accessibility: resolution.value.accessibility }),
        scope: {
          path: scopePath,
          value: readDataPointer(surface.dataModel, scopePath),
        },
        renderChild,
        dispatch,
      },
    }),
  );
}

function createPresenterError(
  surface: A2UIRenderingSurface,
  catalogId: string | undefined,
  componentId: string,
  cause: unknown,
): A2UIRendererError {
  return {
    code: "PRESENTER_ERROR",
    message: `A2UI component "${componentId}" presenter failed to render`,
    severity: "error",
    surfaceId: surface.surfaceId,
    ...(catalogId === undefined ? {} : { catalogId }),
    componentId,
    cause,
  };
}

function resolvePresenter(
  internals: A2UIEngineInternals,
  catalog: A2UIRenderingCatalog | undefined,
  catalogId: string | undefined,
  surface: A2UIRenderingSurface,
  componentId: string,
  scopePath: string,
  collectionIndex: number | undefined,
  setData: A2UIDataSetter,
  createSetter: A2UISetterFactory,
): PresenterResolution {
  if (catalog === undefined) {
    return failure({
      code: "UNKNOWN_CATALOG",
      message:
        catalogId === undefined
          ? "A2UI component has no catalog"
          : `A2UI catalog "${catalogId}" is not registered`,
      severity: "error",
      surfaceId: surface.surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
    });
  }

  const component = Object.prototype.hasOwnProperty.call(
    surface.components,
    componentId,
  )
    ? surface.components[componentId]
    : undefined;
  if (component === undefined) {
    return failure({
      code: "INVALID_REFERENCE",
      message: `A2UI component "${componentId}" does not exist`,
      severity: "error",
      surfaceId: surface.surfaceId,
      catalogId: catalog.id,
      componentId,
    });
  }

  const definition = Object.prototype.hasOwnProperty.call(
    catalog.components,
    component.type,
  )
    ? catalog.components[component.type]
    : undefined;
  if (definition === undefined) {
    return failure({
      code: "UNKNOWN_COMPONENT",
      message: `A2UI component type "${component.type}" is not registered`,
      severity: "error",
      surfaceId: surface.surfaceId,
      catalogId: catalog.id,
      componentId,
    });
  }

  const parsed = definition.schema.safeParse(component.props);
  if (!parsed.success) {
    return failure({
      code: "INVALID_COMPONENT_PROPS",
      message: `A2UI component "${componentId}" has invalid properties`,
      severity: "error",
      surfaceId: surface.surfaceId,
      catalogId: catalog.id,
      componentId,
      path: zodIssuePath(parsed.error.issues[0]?.path),
      cause: parsed.error,
    });
  }

  if (typeof definition.presenter !== "function") {
    return failure({
      code: "PRESENTER_ERROR",
      message: `A2UI component type "${component.type}" has no presenter`,
      severity: "error",
      surfaceId: surface.surfaceId,
      catalogId: catalog.id,
      componentId,
    });
  }

  try {
    const parsedProps: Record<string, unknown> = parsed.data;
    const templateIndices = internals.tracksCollectionIndices
      ? new Map<string, Map<string, number>>()
      : undefined;
    const props = resolvePresenterProps(
      definition.schema,
      parsedProps,
      surface.dataModel,
      scopePath,
      setData,
      internals.getBindingRules(catalog.id, surface, component),
      createSetter,
      templateIndices === undefined
        ? undefined
        : {
            collectionIndex,
            onTemplateChild(
              { id, basePath }: A2UIResolvedChild,
              index: number,
            ): void {
              const indices =
                templateIndices.get(id) ?? new Map<string, number>();
              indices.set(basePath, index);
              templateIndices.set(id, indices);
            },
          },
    );
    const pendingFunctions: (() => Promise<void>)[] = [];
    const onPending = (start: () => Promise<void>): void => {
      pendingFunctions.push(start);
    };
    const accessibility = internals.resolveAccessibility?.(
      surface,
      component,
      scopePath,
      collectionIndex,
      onPending,
    );
    const validation = internals.resolveValidation?.(
      surface,
      component,
      scopePath,
      collectionIndex,
      onPending,
    );
    return {
      success: true,
      value: {
        presenter: definition.presenter as A2UIPresenter<
          Record<string, unknown>
        >,
        props,
        ...(validation === undefined ? {} : { validation }),
        ...(pendingFunctions.length === 0 ? {} : { pendingFunctions }),
        ...(accessibility === undefined ? {} : { accessibility }),
        ...(templateIndices?.size ? { templateIndices } : {}),
      },
    };
  } catch (cause) {
    if (cause instanceof A2UIPendingFunctionCall) {
      return { success: false, pending: cause };
    }
    const functionError = isA2UIFunctionInvocationError(cause);
    return failure({
      code: functionError ? "FUNCTION_ERROR" : "BINDING_ERROR",
      message: functionError
        ? `A2UI component "${componentId}" function evaluation failed`
        : `A2UI component "${componentId}" has an invalid binding`,
      severity: "error",
      surfaceId: surface.surfaceId,
      catalogId: catalog.id,
      componentId,
      cause,
    });
  }
}

function readNestedProperty(
  value: unknown,
  path: readonly (string | number)[],
): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    current = (current as Readonly<Record<string | number, unknown>>)[key];
  }
  return current;
}

function failure(error: A2UIRendererError): PresenterResolution {
  return { success: false, error };
}

function zodIssuePath(path: PropertyKey[] | undefined): string {
  if (path === undefined || path.length === 0) {
    return "/";
  }

  return `/${path.map((part) => String(part).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
}
