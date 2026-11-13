import { cloneJson } from "./json.js";
import type { z } from "zod";
import {
  A2UI_ENGINE_INTERNALS,
  type A2UIEngineInternals,
  type A2UIRenderingCatalog,
  type A2UIRenderingComponent,
  type A2UIRenderingSurface,
} from "../../engine/internals.js";
import type {
  A2UIEngineOptions,
  A2UIRegisteredComponent,
} from "../../engine/types.js";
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
import { validateGraphUpdate } from "../../validation/validateGraph.js";
import {
  A2UIArrayLengthLimitError,
  readDataPointer,
  updateDataPointer,
} from "../dataPointer.js";
import {
  createBindingRules,
  readBindingPath,
  resolveExpression,
  validateDynamicValue,
} from "./bindings.js";
import {
  executeFunction,
  InvalidFunctionCallError,
  prepareFunction,
  prepareFunctionResult,
  validateFunctionDefinition,
  type FunctionCall,
  type FunctionContext,
  type FunctionDefinition,
  type InvokeFunction,
} from "./functions.js";
import { isA2UIFunctionInvocationError } from "../../errors/functionInvocation.js";
import {
  resolveAction,
  validateAction,
  type Action,
  type ActionMessage,
} from "./actions.js";
import {
  AgentMessageSchema,
  FunctionCallIdMessageSchema,
  type CallRendererFunction,
  type FunctionEnvelopeErrorMessage,
  type RendererFunctionResponseMessage,
  type SurfaceMessageSchema,
} from "./wireSchemas.js";
import {
  validatePlacement,
  type ComponentPlacement,
  type PlacementError,
} from "./validatePlacement.js";
import {
  resolveChecks,
  type CheckRule,
  type CheckableComponent,
} from "./checks.js";
import {
  AccessibilitySchema,
  prepareAccessibility,
  resolveAccessibility,
  type AccessibilityExpressions,
} from "./accessibility.js";
import {
  prepareRendererCapabilities,
  prepareRendererDataModel,
  type RendererCapabilities,
  type RendererCapabilitiesOptions,
  type RendererDataModel,
} from "./rendererMetadata.js";

interface SurfaceComponent extends A2UIRenderingComponent {
  readonly catalogId: string;
  readonly checks?: readonly CheckRule[];
  readonly accessibility?: AccessibilityExpressions;
  readonly metadata?: A2UIExtensionMetadata;
}

interface SurfaceSnapshot extends Omit<
  A2UIRenderingSurface,
  "theme" | "components"
> {
  readonly version: "1.0";
  readonly metadata?: A2UIExtensionMetadata;
  readonly components: Readonly<Record<string, SurfaceComponent>>;
}

interface RegisteredCatalog extends A2UIRenderingCatalog {
  readonly protocolVersion?: string;
  readonly functions?: readonly FunctionDefinition[];
  readonly components: Readonly<
    Record<
      string,
      A2UIRegisteredComponent & ComponentPlacement & CheckableComponent
    >
  >;
}

type RendererMessage =
  | ActionMessage
  | RendererFunctionResponseMessage
  | FunctionEnvelopeErrorMessage
  | {
      readonly version: "1.0";
      readonly error: Pick<
        PlacementError,
        "code" | "surfaceId" | "path" | "message"
      >;
    };

type EngineOptions = Pick<A2UIEngineOptions, "limits" | "onError"> & {
  readonly catalogs: readonly RegisteredCatalog[];
  readonly onRendererMessage?: (
    message: RendererMessage,
  ) => void | Promise<void>;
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
  const functionsByCatalog = new Map<
    string,
    ReadonlyMap<string, FunctionDefinition>
  >();
  for (const catalog of catalogs.values()) {
    if (
      catalog.protocolVersion !== undefined &&
      catalog.protocolVersion !== "1.0"
    )
      continue;
    const definitions = new Map<string, FunctionDefinition>();
    for (const definition of catalog.functions ?? []) {
      validateFunctionDefinition(definition);
      if (definitions.has(definition.name)) {
        throw new TypeError(
          `A2UI catalog "${catalog.id}" contains duplicate function "${definition.name}"`,
        );
      }
      definitions.set(definition.name, Object.freeze({ ...definition }));
    }
    functionsByCatalog.set(catalog.id, definitions);
  }
  const supportedCatalogIds = Object.freeze([...functionsByCatalog.keys()]);

  const surfaces = new Map<string, SurfaceSnapshot>();
  const usedSurfaceIds = new Set<string>();
  const receivedFunctionCallIds = new Set<string>();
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
    surfaceErrors.delete(surfaceId);
    notify(surfaceId);
  }

  function resolveCatalog(
    catalogId: string | undefined,
    surfaceId: string,
    path: string,
    componentId?: string,
  ): RegisteredCatalog | undefined {
    const catalog =
      catalogId === undefined ? undefined : catalogs.get(catalogId);
    const context = {
      severity: "error" as const,
      surfaceId,
      path,
      ...(catalogId === undefined ? {} : { catalogId }),
      ...(componentId === undefined ? {} : { componentId }),
    };
    if (catalog === undefined) {
      reportError({
        ...context,
        code: "UNKNOWN_CATALOG",
        message:
          catalogId === undefined
            ? "A2UI component has no catalog ID or surface default"
            : "A2UI catalog is not registered",
      });
      return undefined;
    }
    if (
      catalog.protocolVersion !== undefined &&
      catalog.protocolVersion !== "1.0"
    ) {
      reportError({
        ...context,
        code: "UNSUPPORTED_VERSION",
        message: "A2UI catalog does not support protocol 1.0",
      });
      return undefined;
    }
    return catalog;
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
    const updates = [];
    for (const [index, component] of components.entries()) {
      const catalog = resolveCatalog(
        component["@catalogId"] ?? catalogId,
        surfaceId,
        `/${operation}/components/${String(index)}/@catalogId`,
        component.id,
      );
      if (catalog === undefined) return undefined;

      const definition = Object.hasOwn(catalog.components, component.component)
        ? catalog.components[component.component]
        : undefined;
      const legacyAccessibility =
        Object.hasOwn(component, "accessibility") &&
        definition !== undefined &&
        !Object.hasOwn(
          definition.schema.shape as z.ZodRawShape,
          "accessibility",
        );
      const attributes = component["@accessibility"];
      let accessibility: AccessibilityExpressions | undefined;
      if (attributes !== undefined || legacyAccessibility) {
        try {
          accessibility = prepareAccessibility(
            attributes ?? AccessibilitySchema.parse(component.accessibility),
          );
        } catch (cause) {
          reportError({
            code: "INVALID_COMPONENT_PROPS",
            message: "A2UI component has invalid @accessibility",
            severity: "error",
            surfaceId,
            catalogId: catalog.id,
            componentId: component.id,
            path: `/${operation}/components/${String(index)}/${attributes === undefined ? "accessibility" : "@accessibility"}`,
            cause,
          });
          return undefined;
        }
      }
      const wireChecks = component["@checks"];
      let checks: readonly CheckRule[] | undefined;
      if (wireChecks !== undefined) {
        try {
          if (definition !== undefined && definition.checkable !== true) {
            throw new TypeError("A2UI component does not support @checks");
          }
          for (const check of wireChecks) validateDynamicValue(check.condition);
          checks = cloneJson(wireChecks, true) as readonly CheckRule[];
        } catch (cause) {
          reportError({
            code: "INVALID_COMPONENT_PROPS",
            message: "A2UI component has invalid @checks",
            severity: "error",
            surfaceId,
            catalogId: catalog.id,
            componentId: component.id,
            path: `/${operation}/components/${String(index)}/@checks`,
            cause,
          });
          return undefined;
        }
      }
      const fields = { ...component };
      delete fields["@catalogId"];
      delete fields["@checks"];
      delete fields["@accessibility"];
      if (legacyAccessibility) delete fields.accessibility;
      const metadata = fields["@metadata"];
      delete fields["@metadata"];
      updates.push({
        component: fields,
        catalog,
        metadata: {
          catalogId: catalog.id,
          ...(checks === undefined ? {} : { checks }),
          ...(accessibility === undefined ? {} : { accessibility }),
          ...(metadata === undefined ? {} : { metadata }),
        },
      });
    }
    const validation = validateGraphUpdate({
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      getCatalog: (component) => catalogs.get(component.catalogId),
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

    const placementError = validatePlacement(
      surfaceId,
      validation.components,
      validation.edges,
      (component) => {
        const definitions = catalogs.get(component.catalogId)?.components;
        return definitions !== undefined &&
          Object.hasOwn(definitions, component.type)
          ? definitions[component.type]
          : undefined;
      },
    );
    if (placementError !== undefined) {
      reportError(placementError);
      const { code, path, message } = placementError;
      void deliverMessage(surfaceId, {
        version: "1.0",
        error: { code, surfaceId, path, message },
      });
      return undefined;
    }

    return {
      rootId: Object.hasOwn(validation.components, "root") ? "root" : null,
      components: validation.components,
      pendingComponentIds: validation.pendingComponentIds,
    };
  }

  function getFunctionDefinition(
    call: FunctionCall,
    defaultCatalogId: string | undefined,
  ): FunctionDefinition {
    const name = call["@call"];
    const catalogId = call.catalogId ?? defaultCatalogId;
    const definition =
      catalogId === undefined
        ? undefined
        : functionsByCatalog.get(catalogId)?.get(name);
    if (definition === undefined) {
      throw new InvalidFunctionCallError(
        name,
        "A2UI function is not registered in the resolved catalog",
      );
    }
    return definition;
  }

  function createInvoker(
    defaultCatalogId: string | undefined,
    context: FunctionContext,
  ): InvokeFunction {
    return (call, resolveArgument) =>
      executeFunction(
        getFunctionDefinition(call, defaultCatalogId),
        call,
        resolveArgument,
        context,
      );
  }

  async function answerRendererFunction({
    functionCallId,
    surfaceId,
    callFunction,
  }: CallRendererFunction): Promise<void> {
    if (receivedFunctionCallIds.has(functionCallId)) return;
    receivedFunctionCallIds.add(functionCallId);

    const surface =
      surfaceId === undefined ? undefined : surfaces.get(surfaceId);
    let failure: { cause: unknown } | undefined;
    let response: RendererFunctionResponseMessage["rendererFunctionResponse"];
    try {
      if (surfaceId !== undefined && surface === undefined) {
        throw new InvalidFunctionCallError(
          callFunction["@call"],
          "A2UI function surface does not exist",
        );
      }
      const definition = getFunctionDefinition(callFunction, undefined);
      const dataModel = surface === undefined ? {} : surface.dataModel;
      const invoke = createInvoker(callFunction.catalogId, "agent");
      const execute = prepareFunction(
        definition,
        callFunction,
        (argument) =>
          resolveExpression(
            cloneJson(argument),
            dataModel,
            "/",
            undefined,
            invoke,
          ),
        "agent",
      );
      const result = await execute();
      const value = prepareFunctionResult(result, definition.returnType);
      response = { functionCallId, value: value === undefined ? null : value };
    } catch (cause) {
      failure = { cause };
      const invalid = cause instanceof InvalidFunctionCallError;
      response = {
        functionCallId,
        error: invalid
          ? {
              code: "INVALID_FUNCTION_CALL",
              message: "A2UI function call was rejected",
            }
          : {
              code: "EXECUTION_ERROR",
              message: "A2UI function execution failed",
            },
      };
    }
    if (
      disposed ||
      (surfaceId !== undefined &&
        surface !== undefined &&
        !surfaces.has(surfaceId))
    )
      return;
    if ("error" in response) {
      reject(
        "FUNCTION_ERROR",
        response.error.message,
        undefined,
        failure?.cause,
      );
    }
    await deliverMessage(surfaceId, {
      version: "1.0",
      rendererFunctionResponse: response,
    });
  }

  const internals: A2UIEngineInternals = {
    readBindingPath,
    tracksCollectionIndices: true,
    getComponentCatalogId: (
      _surface: A2UIRenderingSurface,
      component: A2UIRenderingComponent | undefined,
    ): string | undefined => component?.catalogId,
    getBindingRules: (_catalogId, surface) =>
      createBindingRules(createInvoker(surface.catalogId, "binding")),
    resolveAccessibility(
      surface,
      component,
      scopePath,
      collectionIndex,
    ): A2UIAccessibility | undefined {
      const attributes = (component as SurfaceComponent).accessibility;
      if (attributes === undefined) return undefined;
      const invoke = createInvoker(surface.catalogId, "binding");
      return resolveAccessibility(attributes, (expression) =>
        resolveExpression(
          expression,
          surface.dataModel,
          scopePath,
          collectionIndex,
          invoke,
        ),
      );
    },
    resolveValidation(
      surface,
      component,
      scopePath,
      collectionIndex,
    ): A2UIValidationState | undefined {
      const checks = (component as SurfaceComponent).checks;
      if (checks === undefined) return undefined;
      const invoke = createInvoker(surface.catalogId, "binding");
      return resolveChecks(checks, (condition) =>
        resolveExpression(
          condition,
          surface.dataModel,
          scopePath,
          collectionIndex,
          invoke,
        ),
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
      let message: ActionMessage | undefined;
      try {
        message = resolveAction(action, {
          surfaceId,
          sourceComponentId: componentId,
          scopePath,
          dataModel: surface.dataModel,
          collectionIndex,
          invoke: createInvoker(surface.catalogId, "action"),
          metadata,
        });
      } catch (cause) {
        reject(
          isA2UIFunctionInvocationError(cause)
            ? "FUNCTION_ERROR"
            : "INVALID_MESSAGE",
          "A2UI 1.0 action could not be resolved",
          surfaceId,
          cause,
        );
        return;
      }
      if (message !== undefined) void deliverMessage(surfaceId, message);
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

  return Object.freeze({
    [A2UI_ENGINE_INTERNALS]: internals,
    applyMessage(input: unknown): void {
      if (disposed) return;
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
      receivedFunctionCallIds.clear();
      surfaceErrors.clear();
      listeners.clear();
    },
  });
}
