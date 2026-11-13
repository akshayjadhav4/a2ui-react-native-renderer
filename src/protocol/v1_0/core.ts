import { cloneJson } from "./json.js";
import {
  A2UI_ENGINE_INTERNALS,
  type A2UIEngineInternals,
  type A2UIRenderingComponent,
  type A2UIRenderingSurface,
} from "../../engine/internals.js";
import type {
  A2UIEngineOptions,
  A2UIRegisteredCatalog,
} from "../../engine/types.js";
import type { A2UIComponentAction } from "../../catalog/types.js";
import type { A2UIRendererError } from "../../errors/types.js";
import {
  measureSerializedBytes,
  resolveA2UIResourceLimits,
} from "../../validation/limits.js";
import { validateComponentUpdate } from "../../validation/validateGraph.js";
import {
  A2UIArrayLengthLimitError,
  readDataPointer,
  updateDataPointer,
} from "../dataPointer.js";
import { bindingRules, validateDynamicValue } from "./bindings.js";
import {
  resolveAction,
  validateAction,
  type Action,
  type ActionMessage,
} from "./actions.js";
import { SurfaceMessageSchema } from "./wireSchemas.js";

interface SurfaceSnapshot extends Omit<
  A2UIRenderingSurface,
  "theme" | "components"
> {
  readonly version: "1.0";
  readonly components: Readonly<
    Record<
      string,
      A2UIRenderingComponent & {
        readonly catalogId: string;
      }
    >
  >;
}

type EngineOptions = Pick<
  A2UIEngineOptions,
  "catalogs" | "limits" | "onError"
> & {
  readonly onRendererMessage?: (message: ActionMessage) => void | Promise<void>;
};
type Creation = Extract<
  ReturnType<typeof SurfaceMessageSchema.parse>,
  { createSurface: unknown }
>["createSurface"];

export function createA2UIEngine(options: EngineOptions) {
  const limits = resolveA2UIResourceLimits(options.limits);
  const catalogs = new Map(
    options.catalogs.map((catalog) => [catalog.id, catalog]),
  );
  if (catalogs.size === 0 || catalogs.size !== options.catalogs.length) {
    throw new TypeError(
      "A2UI engine requires at least one catalog and unique catalog IDs",
    );
  }

  const surfaces = new Map<string, SurfaceSnapshot>();
  const usedSurfaceIds = new Set<string>();
  const surfaceErrors = new Map<string, A2UIRendererError>();
  const listeners = new Map<string, Set<() => void>>();
  let errors: readonly A2UIRendererError[] = Object.freeze([]);
  let disposed = false;

  function notify(surfaceId: string): void {
    for (const listener of listeners.get(surfaceId) ?? []) listener();
  }

  function reportError(error: A2UIRendererError): void {
    if (disposed) return;
    const frozenError = Object.freeze({ ...error });
    errors = Object.freeze([...errors, frozenError]);
    if (error.surfaceId !== undefined)
      surfaceErrors.set(error.surfaceId, frozenError);
    try {
      options.onError?.(frozenError);
    } catch {
      // Consumer diagnostics must not interrupt the renderer.
    }
    if (error.surfaceId !== undefined) notify(error.surfaceId);
  }

  function reject(
    code: A2UIRendererError["code"],
    message: string,
    surfaceId?: string,
    cause?: unknown,
  ): void {
    reportError({
      code,
      message,
      severity: "error",
      ...(surfaceId === undefined ? {} : { surfaceId }),
      ...(cause === undefined ? {} : { cause }),
    });
  }

  function createSurface(creation: Creation): void {
    const {
      surfaceId,
      catalogId,
      sendDataModel,
      components = [],
      dataModel = {},
    } = creation;
    if (usedSurfaceIds.has(surfaceId)) {
      reject(
        "INVALID_MESSAGE",
        "A2UI surface ID has already been used",
        surfaceId,
      );
      return;
    }

    if (catalogId !== undefined && !catalogs.has(catalogId)) {
      reject(
        "UNKNOWN_CATALOG",
        "A2UI surface catalog is not registered",
        surfaceId,
      );
      return;
    }

    const graph = validateGraph(
      surfaceId,
      catalogId,
      {},
      components,
      "createSurface",
    );
    if (graph === undefined) return;

    let initialDataModel: unknown;
    try {
      initialDataModel = cloneJson(dataModel);
      if (measureSerializedBytes(initialDataModel) > limits.maxDataModelBytes) {
        reject(
          "RESOURCE_LIMIT_EXCEEDED",
          "A2UI initial data model exceeds the byte limit",
          surfaceId,
        );
        return;
      }
    } catch (cause) {
      reject(
        "INVALID_MESSAGE",
        "A2UI initial data model must contain JSON values",
        surfaceId,
        cause,
      );
      return;
    }

    surfaces.set(
      surfaceId,
      Object.freeze({
        version: "1.0",
        surfaceId,
        ...(catalogId === undefined ? {} : { catalogId }),
        ...graph,
        dataModel: initialDataModel,
        sendDataModel: sendDataModel ?? false,
        revision: 1,
      }),
    );
    usedSurfaceIds.add(surfaceId);
    surfaceErrors.delete(surfaceId);
    notify(surfaceId);
  }

  function updateDataModel(
    surfaceId: string,
    path: string,
    value: unknown,
    fromAgent: boolean,
  ): void {
    if (disposed) return;
    const current = surfaces.get(surfaceId);
    if (current === undefined) {
      reject("INVALID_MESSAGE", "A2UI surface does not exist", surfaceId);
      return;
    }

    const reportUpdateError = (
      code: A2UIRendererError["code"],
      message: string,
      field: "path" | "value",
      cause?: unknown,
    ): void => {
      reportError({
        code,
        message,
        severity: "error",
        surfaceId,
        path: fromAgent ? `/updateDataModel/${field}` : path,
        ...(cause === undefined ? {} : { cause }),
      });
    };

    let acceptedValue: unknown;
    try {
      acceptedValue = cloneJson(value);
    } catch (cause) {
      reportUpdateError(
        "INVALID_MESSAGE",
        "A2UI data update must contain JSON values",
        "value",
        cause,
      );
      return;
    }

    const oversized = (): void => {
      reportUpdateError(
        "RESOURCE_LIMIT_EXCEEDED",
        "A2UI data model exceeds the byte limit",
        "value",
      );
    };
    let dataModel: unknown;
    try {
      const removes = fromAgent && value === null;
      const clearsRoot = removes && (path === "/" || path === "");
      if (
        removes &&
        !clearsRoot &&
        readDataPointer(current.dataModel, path) === undefined
      )
        return;
      // Each serialized array entry requires at least one byte, plus separators.
      const maxArrayLength = Math.floor((limits.maxDataModelBytes - 1) / 2);
      dataModel = updateDataPointer(
        current.dataModel,
        path,
        clearsRoot ? Object.freeze({}) : removes ? undefined : acceptedValue,
        maxArrayLength,
      );
    } catch (cause) {
      if (cause instanceof A2UIArrayLengthLimitError) oversized();
      else
        reportUpdateError(
          "BINDING_ERROR",
          "Invalid A2UI data model pointer",
          "path",
          cause,
        );
      return;
    }

    if (measureSerializedBytes(dataModel) > limits.maxDataModelBytes) {
      oversized();
      return;
    }
    surfaces.set(
      surfaceId,
      Object.freeze({ ...current, dataModel, revision: current.revision + 1 }),
    );
    surfaceErrors.delete(surfaceId);
    notify(surfaceId);
  }

  function validateGraph(
    surfaceId: string,
    catalogId: string | undefined,
    current: SurfaceSnapshot["components"],
    components: NonNullable<Creation["components"]>,
    operation: "createSurface" | "updateComponents",
  ):
    | Pick<SurfaceSnapshot, "rootId" | "components" | "pendingComponentIds">
    | undefined {
    if (components.length === 0) {
      return {
        rootId: null,
        components: Object.freeze({}),
        pendingComponentIds: Object.freeze(["root"]),
      };
    }

    const existingCatalogId = Object.values(current)[0]?.catalogId;
    const graphCatalogId =
      existingCatalogId ?? components[0]?.["@catalogId"] ?? catalogId;
    const graphCatalog =
      graphCatalogId === undefined ? undefined : catalogs.get(graphCatalogId);
    const catalogIds = components.map(
      (component) => component["@catalogId"] ?? catalogId,
    );
    if (
      graphCatalog === undefined ||
      catalogIds.some((id) => id === undefined || !catalogs.has(id))
    ) {
      reject(
        "UNKNOWN_CATALOG",
        "A2UI component has no registered catalog",
        surfaceId,
      );
      return undefined;
    }
    if (catalogIds.some((id) => id !== graphCatalogId)) {
      reject(
        "INVALID_MESSAGE",
        "This renderer does not yet support mixed catalogs",
        surfaceId,
      );
      return undefined;
    }

    const updates = components.map((component) => {
      const props = { ...component };
      delete props["@catalogId"];
      delete props["@accessibility"];
      delete props["@metadata"];
      return props;
    });
    const validation = validateComponentUpdate({
      surfaceId,
      catalog: graphCatalog,
      current,
      updates,
      limits,
      validateExpressions(
        value: unknown,
        kind: "DYNAMIC" | "ACTION" | "CHECKABLE",
      ): void {
        if (kind === "DYNAMIC") validateDynamicValue(value);
        if (kind === "ACTION") validateAction(value);
      },
    });
    if (!validation.success) {
      const { error } = validation;
      const path = error.path?.replace(
        /^\/updateComponents\//,
        `/${operation}/`,
      );
      reportError({ ...error, ...(path === undefined ? {} : { path }) });
      return undefined;
    }

    const graph = Object.freeze(
      Object.fromEntries(
        Object.entries(validation.components).map(([id, component]) => {
          const previous = Object.hasOwn(current, id) ? current[id] : undefined;
          return [
            id,
            previous === component
              ? previous
              : Object.freeze({ ...component, catalogId: graphCatalog.id }),
          ];
        }),
      ),
    );
    return {
      rootId: Object.hasOwn(graph, "root") ? "root" : null,
      components: graph,
      pendingComponentIds: validation.pendingComponentIds,
    };
  }

  const internals: A2UIEngineInternals = {
    readBindingPath: bindingRules.readBindingPath,
    tracksCollectionIndices: true,
    getComponentCatalogId: (
      _surface: A2UIRenderingSurface,
      component: A2UIRenderingComponent | undefined,
    ): string | undefined => component?.catalogId,
    getBindingRules: () => bindingRules,
    getCatalog: (catalogId: string): A2UIRegisteredCatalog | undefined =>
      catalogs.get(catalogId),
    getSurfaceError: (surfaceId: string): A2UIRendererError | undefined =>
      surfaceErrors.get(surfaceId),
    reportError,
    setDataValue: (surfaceId: string, path: string, value: unknown): void => {
      updateDataModel(surfaceId, path, value, false);
    },
    dispatchAction(
      surfaceId: string,
      componentId: string,
      scopePath: string,
      action: A2UIComponentAction | Action,
      collectionIndex?: number,
    ): void {
      if (disposed) return;
      const surface = surfaces.get(surfaceId);
      if (
        surface === undefined ||
        !Object.hasOwn(surface.components, componentId)
      ) {
        reject(
          "INVALID_MESSAGE",
          "Cannot dispatch an A2UI action from a missing component",
          surfaceId,
        );
        return;
      }
      let message: ActionMessage;
      try {
        message = resolveAction(action, {
          surfaceId,
          sourceComponentId: componentId,
          scopePath,
          dataModel: surface.dataModel,
          collectionIndex,
        });
      } catch (cause) {
        reject(
          "INVALID_MESSAGE",
          "A2UI 1.0 action could not be resolved",
          surfaceId,
          cause,
        );
        return;
      }
      void deliverAction(message);
    },
  };

  async function deliverAction(message: ActionMessage): Promise<void> {
    try {
      await options.onRendererMessage?.(message);
    } catch (cause) {
      reject(
        "INVALID_MESSAGE",
        "A2UI renderer message callback failed",
        message.action.surfaceId,
        cause,
      );
    }
  }

  return Object.freeze({
    [A2UI_ENGINE_INTERNALS]: internals,
    applyMessage(input: unknown): void {
      if (disposed) return;
      const parsed = SurfaceMessageSchema.safeParse(input);
      if (!parsed.success) {
        const wrongVersion =
          typeof input === "object" &&
          input !== null &&
          "version" in input &&
          typeof input.version === "string" &&
          input.version !== "1.0";
        reject(
          wrongVersion ? "UNSUPPORTED_VERSION" : "INVALID_MESSAGE",
          wrongVersion
            ? "Only A2UI 1.0 messages are supported"
            : "Invalid A2UI 1.0 message",
          undefined,
          parsed.error,
        );
        return;
      }
      const message = parsed.data;
      if ("createSurface" in message) {
        createSurface(message.createSurface);
        return;
      }
      if ("updateDataModel" in message) {
        const { surfaceId, path = "/", value } = message.updateDataModel;
        updateDataModel(surfaceId, path, value, true);
        return;
      }
      if ("deleteSurface" in message) {
        const { surfaceId } = message.deleteSurface;
        if (surfaces.delete(surfaceId)) {
          surfaceErrors.delete(surfaceId);
          notify(surfaceId);
        }
        return;
      }
      const { surfaceId, components } = message.updateComponents;
      const current = surfaces.get(surfaceId);
      if (current === undefined) {
        reject("INVALID_MESSAGE", "A2UI surface does not exist", surfaceId);
        return;
      }
      const graph = validateGraph(
        surfaceId,
        current.catalogId,
        current.components,
        components,
        "updateComponents",
      );
      if (graph === undefined) return;
      surfaces.set(
        surfaceId,
        Object.freeze({ ...current, ...graph, revision: current.revision + 1 }),
      );
      surfaceErrors.delete(surfaceId);
      notify(surfaceId);
    },
    getSurface: (surfaceId: string) => surfaces.get(surfaceId),
    getErrors: () => errors,
    subscribeSurface(surfaceId: string, listener: () => void): () => void {
      const current = listeners.get(surfaceId) ?? new Set<() => void>();
      current.add(listener);
      listeners.set(surfaceId, current);
      return () => {
        current.delete(listener);
        if (current.size === 0 && listeners.get(surfaceId) === current) {
          listeners.delete(surfaceId);
        }
      };
    },
    dispose(): void {
      disposed = true;
      surfaces.clear();
      usedSurfaceIds.clear();
      surfaceErrors.clear();
      listeners.clear();
    },
  });
}
