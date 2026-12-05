import { createEngineSnapshot } from "../../engine/snapshot.js";
import { validateCatalogSchemas } from "../../catalog/validateSchemas.js";
import { validateWireComponentCount } from "../../validation/componentCount.js";
import { cloneJson } from "./json.js";
import {
  A2UI_ENGINE_INTERNALS,
  type A2UIEngineInternals,
  type A2UIRenderingCatalog,
  type A2UIRenderingComponent,
  type A2UIRenderingSurface,
} from "../../engine/internals.js";
import type { A2UIEngineSnapshot } from "../../engine/types.js";
import type {
  A2UIAccessibility,
  A2UIComponentAction,
  A2UIExtensionMetadata,
  A2UIValidationState,
} from "../../catalog/types.js";
import type { A2UIRendererError } from "../../errors/types.js";
import {
  measureSerializedBytes,
  resolveA2UIResourceLimits,
} from "../../validation/limits.js";
import {
  A2UIArrayLengthLimitError,
  readDataPointer,
  updateDataPointer,
} from "../dataPointer.js";
import {
  createBindingRules,
  readBindingPath,
  resolveExpression,
} from "./bindings.js";
import { createRendererFunctions } from "./rendererFunctions.js";
import { createAgentFunctions } from "./agentFunctions.js";
import {
  A2UIAgentFunctionError,
  isA2UIFunctionInvocationError,
} from "../../errors/functionInvocation.js";
import {
  resolveActionWithAgent,
  type Action,
  type ActionMessage,
} from "./actions.js";
import {
  AgentMessageSchema,
  FunctionCallIdMessageSchema,
} from "./wireSchemas.js";
import { resolveChecks } from "./checks.js";
import { resolveAccessibility } from "./accessibility.js";
import {
  createSurfaceGraphValidator,
  type SurfaceComponent,
  type SurfaceCreation,
  type SurfaceSnapshot,
} from "./surfaceGraph.js";
import {
  prepareRendererCapabilities,
  prepareRendererDataModel,
  type RendererCapabilities,
  type RendererCapabilitiesOptions,
  type RendererDataModel,
} from "./rendererMetadata.js";

import type { Engine, EngineOptions, RendererMessage } from "./types.js";
export type { EngineOptions, RendererMessage } from "./types.js";

const COMPONENT_LIST_MESSAGES = {
  versions: ["1.0"],
  operations: ["updateComponents", "createSurface"],
} as const;

export function createA2UIEngine(options: EngineOptions): Engine {
  validateCatalogSchemas(options.catalogs);
  const limits = resolveA2UIResourceLimits(options.limits);
  const functionTimeoutMs = options.functionTimeoutMs ?? 30_000;
  if (
    !Number.isInteger(functionTimeoutMs) ||
    functionTimeoutMs <= 0 ||
    functionTimeoutMs > 2_147_483_647
  ) {
    throw new TypeError(
      "A2UI functionTimeoutMs must be an integer from 1 to 2147483647",
    );
  }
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
  const engineListeners = new Set<() => void>();
  let snapshot: A2UIEngineSnapshot = createEngineSnapshot(
    0,
    Object.freeze([]),
    surfaceErrors,
    errors,
  );

  function notify(surfaceId?: string): void {
    snapshot = createEngineSnapshot(
      snapshot.revision + 1,
      Object.freeze([...surfaces.keys()]),
      surfaceErrors,
      errors,
      snapshot,
    );
    for (const listener of engineListeners) listener();
    if (surfaceId !== undefined) {
      for (const listener of listeners.get(surfaceId) ?? []) listener();
    }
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
    notify(error.surfaceId);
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

  const rendererFunctions = createRendererFunctions(catalogs.values(), {
    functionTimeoutMs,
    getSurface: (surfaceId) => surfaces.get(surfaceId),
    isDisposed: () => disposed,
    reportFailure: (message, cause) => {
      reject("FUNCTION_ERROR", message, undefined, cause);
    },
    deliverMessage,
  });
  const { createInvoker, answerRendererFunction, supportedCatalogIds } =
    rendererFunctions;

  const agentFunctions = createAgentFunctions({
    functionTimeoutMs,
    getSurface: (surfaceId) => surfaces.get(surfaceId),
    async deliverMessage(message) {
      if (options.onRendererMessage === undefined) {
        throw new TypeError("A2UI agent calls require onRendererMessage");
      }
      await options.onRendererMessage(message);
    },
    onSettled(surfaceId) {
      const current = surfaces.get(surfaceId);
      if (current === undefined) return;
      surfaces.set(
        surfaceId,
        Object.freeze({ ...current, revision: current.revision + 1 }),
      );
      notify(surfaceId);
    },
    onFailure(surfaceId, functionCallId, error) {
      reject("FUNCTION_ERROR", error.message, surfaceId, error);
      if (functionCallId === undefined) return;
      void deliverMessage(surfaceId, {
        version: "1.0",
        error: {
          code: "EXPRESSION_ERROR",
          functionCallId,
          message: "A2UI agent function could not be resolved",
        },
      });
    },
  });

  const { resolveCatalog, validateGraph } = createSurfaceGraphValidator(
    catalogs,
    limits,
    reportError,
    ({ code, surfaceId, path, message }) => {
      void deliverMessage(surfaceId, {
        version: "1.0",
        error: { code, surfaceId, path, message },
      });
    },
  );

  function createSurface(creation: SurfaceCreation): void {
    const {
      surfaceId,
      catalogId,
      sendDataModel,
      components = [],
      dataModel = {},
      metadata,
    } = creation;
    if (usedSurfaceIds.has(surfaceId)) {
      reject(
        "INVALID_MESSAGE",
        "A2UI surface ID has already been used",
        surfaceId,
      );
      return;
    }

    if (
      catalogId !== undefined &&
      resolveCatalog(catalogId, surfaceId, "/createSurface/catalogId") ===
        undefined
    ) {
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
        ...(metadata === undefined ? {} : { metadata }),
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
    agentFunctions.reconcileSurface(surfaceId);
    surfaceErrors.delete(surfaceId);
    notify(surfaceId);
  }

  function createBindingInvoker(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
    scopePath: string,
  ) {
    return createInvoker(
      surface.catalogId,
      "binding",
      agentFunctions.createInvoker(surface, component, scopePath, "binding"),
    );
  }

  const internals: A2UIEngineInternals = {
    readBindingPath,
    tracksCollectionIndices: true,
    getComponentCatalogId: (
      _surface: A2UIRenderingSurface,
      component: A2UIRenderingComponent | undefined,
    ): string | undefined => component?.catalogId,
    getBindingRules: (_catalogId, surface, component) =>
      createBindingRules((scopePath) =>
        createBindingInvoker(surface, component, scopePath),
      ),
    resolveAccessibility(
      surface,
      component,
      scopePath,
      collectionIndex,
      onPending,
    ): A2UIAccessibility | undefined {
      const attributes = (component as SurfaceComponent).accessibility;
      if (attributes === undefined) return undefined;
      const invoke = createBindingInvoker(surface, component, scopePath);
      return resolveAccessibility(
        attributes,
        (expression) =>
          resolveExpression(
            expression,
            surface.dataModel,
            scopePath,
            collectionIndex,
            invoke,
          ),
        onPending,
      );
    },
    resolveValidation(
      surface,
      component,
      scopePath,
      collectionIndex,
      onPending,
    ): A2UIValidationState | undefined {
      const checks = (component as SurfaceComponent).checks;
      if (checks === undefined) return undefined;
      const invoke = createBindingInvoker(surface, component, scopePath);
      return resolveChecks(
        checks,
        (condition) =>
          resolveExpression(
            condition,
            surface.dataModel,
            scopePath,
            collectionIndex,
            invoke,
          ),
        onPending,
      );
    },
    getCatalog: (catalogId: string): A2UIRenderingCatalog | undefined =>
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
      metadata?: A2UIExtensionMetadata,
    ): void {
      if (disposed) return;
      const surface = surfaces.get(surfaceId);
      const component =
        surface === undefined || !Object.hasOwn(surface.components, componentId)
          ? undefined
          : surface.components[componentId];
      if (surface === undefined || component === undefined) {
        reject(
          "INVALID_MESSAGE",
          "Cannot dispatch an A2UI action from a missing component",
          surfaceId,
        );
        return;
      }
      const isCurrent = () => {
        const current = surfaces.get(surfaceId);
        return (
          !disposed &&
          current?.components[componentId] === component &&
          current.dataModel === surface.dataModel
        );
      };
      const remote = agentFunctions.createInvoker(
        surface,
        component,
        scopePath,
        "action",
      );
      let invoke = createInvoker(surface.catalogId, "action", remote);
      const send = (message: ActionMessage | undefined): void => {
        if (message !== undefined) void deliverMessage(surfaceId, message);
      };
      const onError = (cause: unknown): void => {
        if (cause instanceof A2UIAgentFunctionError) return;
        reject(
          isA2UIFunctionInvocationError(cause)
            ? "FUNCTION_ERROR"
            : "INVALID_MESSAGE",
          "A2UI 1.0 action could not be resolved",
          surfaceId,
          cause,
        );
      };
      try {
        const result = resolveActionWithAgent(
          action,
          {
            surfaceId,
            sourceComponentId: componentId,
            scopePath,
            dataModel: surface.dataModel,
            collectionIndex,
            invoke: (...args) => invoke(...args),
            metadata,
          },
          isCurrent,
          () => {
            invoke = createInvoker(surface.catalogId, "binding", remote);
          },
        );
        if (result instanceof Promise) {
          void result.then(
            (message) => {
              if (isCurrent()) send(message);
            },
            (cause: unknown) => {
              if (isCurrent()) onError(cause);
            },
          );
        } else {
          send(result);
        }
      } catch (cause) {
        onError(cause);
      }
    },
  };

  async function deliverMessage(
    surfaceId: string | undefined,
    message: RendererMessage,
  ): Promise<void> {
    if (disposed) return;
    try {
      await options.onRendererMessage?.(message);
    } catch (cause) {
      reject(
        "INVALID_MESSAGE",
        "A2UI renderer message callback failed",
        surfaceId,
        cause,
      );
    }
  }

  function applyMessage(input: unknown): void {
    if (disposed) return;
    const error = validateWireComponentCount(
      input,
      limits.maxComponentsPerSurface,
      COMPONENT_LIST_MESSAGES,
    );
    if (error !== undefined) {
      reportError(error);
      return;
    }
    const parsed = AgentMessageSchema.safeParse(input);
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
      const correlated = FunctionCallIdMessageSchema.safeParse(input);
      if (correlated.success) {
        const { functionCallId } = correlated.data.callRendererFunction;
        void deliverMessage(undefined, {
          version: "1.0",
          error: {
            functionCallId,
            code: "INVALID_FUNCTION_CALL",
            message: "Malformed A2UI renderer function call",
          },
        });
      }
      return;
    }
    const message = parsed.data;
    if ("agentFunctionResponse" in message) {
      agentFunctions.acceptResponse(message.agentFunctionResponse);
      return;
    }
    if ("callRendererFunction" in message) {
      void answerRendererFunction(message.callRendererFunction);
      return;
    }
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
        agentFunctions.deleteSurface(surfaceId);
        rendererFunctions.deleteSurface(surfaceId);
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
    agentFunctions.reconcileSurface(surfaceId);
    surfaceErrors.delete(surfaceId);
    notify(surfaceId);
  }

  return Object.freeze({
    [A2UI_ENGINE_INTERNALS]: internals,
    applyMessage,
    applyMessages(messages: readonly unknown[]): void {
      if (disposed || messages.length === 0) return;
      if (messages.length > limits.maxMessagesPerBatch) {
        reject(
          "RESOURCE_LIMIT_EXCEEDED",
          "A2UI message batch exceeds the message limit",
        );
        return;
      }
      for (const message of messages) applyMessage(message);
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      if (disposed) return () => undefined;
      engineListeners.add(listener);
      return () => {
        engineListeners.delete(listener);
      };
    },
    getSurface: (surfaceId: string) => surfaces.get(surfaceId),
    getRendererCapabilities(
      options?: RendererCapabilitiesOptions,
    ): RendererCapabilities {
      return prepareRendererCapabilities(supportedCatalogIds, options);
    },
    getRendererDataModel(
      surfaceIds: readonly string[],
    ): RendererDataModel | undefined {
      return prepareRendererDataModel(surfaceIds, (id) => surfaces.get(id));
    },
    getErrors: () => errors,
    subscribeSurface(surfaceId: string, listener: () => void): () => void {
      if (disposed) return () => undefined;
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
      if (disposed) return;
      disposed = true;
      const activeSurfaceIds = [...surfaces.keys()];
      surfaces.clear();
      usedSurfaceIds.clear();
      rendererFunctions.dispose();
      agentFunctions.dispose();
      surfaceErrors.clear();
      if (activeSurfaceIds.length === 0) notify();
      for (const surfaceId of activeSurfaceIds) notify(surfaceId);
      listeners.clear();
      engineListeners.clear();
    },
  });
}
